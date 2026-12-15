//! 只访问当前应用、服务及账号对应的通用凭据。密钥没有返回前端的接口。
use crate::library::Result;
use windows_sys::Win32::{
    Foundation::{GetLastError, ERROR_NOT_FOUND},
    Security::Credentials::*,
};
use zeroize::{Zeroize, Zeroizing};

fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain([0]).collect()
}

pub struct Vault {
    target: Vec<u16>,
    user: Vec<u16>,
}

impl Vault {
    pub fn new(app: &str, account: &str) -> Result<Self> {
        if account.is_empty()
            || account.len() > 40
            || !account
                .bytes()
                .all(|c| c.is_ascii_alphanumeric() || b"._-".contains(&c))
        {
            return Err("账号标签限 1–40 个英文字母、数字、点、下划线或连字符".into());
        }
        let user = account.to_ascii_lowercase();
        Ok(Self {
            target: wide(&format!("{app}/api.deepseek.com/{user}")),
            user: wide(&user),
        })
    }

    pub fn write(&self, key: String) -> Result<()> {
        let mut key = Zeroizing::new(key.into_bytes());
        if !(8..=512).contains(&key.len()) || !key.iter().all(u8::is_ascii_graphic) {
            return Err("请输入有效的专用密钥，不含空白字符".into());
        }
        let credential = CREDENTIALW {
            Type: CRED_TYPE_GENERIC,
            TargetName: self.target.as_ptr().cast_mut(),
            UserName: self.user.as_ptr().cast_mut(),
            Persist: CRED_PERSIST_LOCAL_MACHINE,
            CredentialBlobSize: key.len() as u32,
            CredentialBlob: key.as_mut_ptr(),
            ..Default::default()
        };
        // 所有指针的缓冲区都存活到同步调用返回。
        if unsafe { CredWriteW(&credential, 0) } == 0 {
            return Err("Windows 凭据管理器写入失败".into());
        }
        Ok(())
    }

    pub fn read(&self) -> Result<Option<Zeroizing<String>>> {
        let mut ptr = std::ptr::null_mut();
        unsafe {
            if CredReadW(self.target.as_ptr(), CRED_TYPE_GENERIC, 0, &mut ptr) == 0 {
                return if GetLastError() == ERROR_NOT_FOUND {
                    Ok(None)
                } else {
                    Err("无法访问 Windows 凭据管理器".into())
                };
            }
            // CredReadW 返回的内存由系统分配，读取后立即擦除密钥并释放。
            let record = &*ptr;
            let result = if record.CredentialBlob.is_null() || record.CredentialBlobSize == 0 {
                None
            } else {
                let bytes = std::slice::from_raw_parts_mut(
                    record.CredentialBlob,
                    record.CredentialBlobSize as usize,
                );
                let value = std::str::from_utf8(bytes)
                    .ok()
                    .map(|s| Zeroizing::new(s.to_owned()));
                bytes.zeroize();
                value
            };
            CredFree(ptr.cast());
            Ok(result)
        }
    }

    pub fn delete(&self) -> Result<()> {
        unsafe {
            if CredDeleteW(self.target.as_ptr(), CRED_TYPE_GENERIC, 0) == 0
                && GetLastError() != ERROR_NOT_FOUND
            {
                return Err("Windows 凭据管理器删除失败".into());
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    #[ignore = "仅在交互式 Windows 会话中操作随机命名的测试凭据"]
    fn windows_vault() -> Result<()> {
        let app = format!("studio.tasteos.test.{}", uuid::Uuid::new_v4());
        let a = Vault::new(&app, "first")?;
        let b = Vault::new(&app, "second")?;
        let token = uuid::Uuid::new_v4().to_string();
        a.write(token.clone())?;
        let result = (|| -> Result<bool> {
            let isolated =
                b.read()?.is_none() && a.read()?.is_some_and(|key| key.as_str() == token);
            a.write(uuid::Uuid::new_v4().to_string())?;
            Ok(isolated && a.read()?.is_some_and(|key| key.as_str() != token))
        })();
        a.delete()?;
        assert!(result? && a.read()?.is_none());
        Ok(())
    }
}
