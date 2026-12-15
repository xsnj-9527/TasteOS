use crate::{pixels, vision::Observation};
use base64::{engine::general_purpose::STANDARD, Engine};
use rusqlite::{params, Connection, OptionalExtension};
use serde::Serialize;
use std::{
    fs,
    io::Write,
    path::{Path, PathBuf},
};
use tauri::{AppHandle, Manager};
use walkdir::WalkDir;

pub type Result<T> = std::result::Result<T, Box<dyn std::error::Error + Send + Sync>>;
const TYPES: [&str; 6] = ["jpeg", "jpg", "png", "webp", "gif", "bmp"];

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Work {
    pub sampler: i64,
    pub id: i64,
    added: i64,
    path: String,
    name: String,
    pub hash: Option<String>,
    pub thumb: Option<PathBuf>,
    width: u32,
    height: u32,
    colors: Vec<String>,
    issue: Option<String>,
    note: String,
    pub vision: Option<Observation>,
    vision_error: Option<String>,
}

#[derive(Serialize, Debug)]
pub struct Imported {
    pub item: Work,
    duplicate: bool,
}

pub struct Library {
    pub db: Connection,
    thumbs: PathBuf,
    captures: PathBuf,
}

fn supported(path: &Path) -> bool {
    path.extension()
        .and_then(|s| s.to_str())
        .is_some_and(|ext| TYPES.iter().any(|t| t.eq_ignore_ascii_case(ext)))
}

fn thumb_path(dir: &Path, hash: &str) -> Result<PathBuf> {
    if hash.len() != 64 || !hash.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err("缩略图标识无效".into());
    }
    Ok(dir.join(format!("{hash}.jpg")))
}

impl Library {
    pub fn from_app(app: &AppHandle) -> Result<Self> {
        Self::open(&app.path().app_local_data_dir()?.join("personal"))
    }
    pub(crate) fn open(root: &Path) -> Result<Self> {
        let thumbs = root.join("thumbs");
        let captures = root.join("captures");
        fs::create_dir_all(&thumbs)?;
        let db = Connection::open(root.join("library.sqlite3"))?;
        db.execute_batch(
            "PRAGMA secure_delete=ON;
          CREATE TABLE IF NOT EXISTS works(
            id INTEGER PRIMARY KEY AUTOINCREMENT, path TEXT NOT NULL, added INTEGER NOT NULL DEFAULT (unixepoch()),
            hash TEXT UNIQUE, width INTEGER DEFAULT 0, height INTEGER DEFAULT 0,
            colors TEXT DEFAULT '[]', version INTEGER DEFAULT 0,
            issue TEXT, note TEXT NOT NULL DEFAULT '', vision TEXT, vision_error TEXT
          );
          CREATE UNIQUE INDEX IF NOT EXISTS broken_source ON works(path) WHERE hash IS NULL;",
        )?;
        crate::history::init(&db)?;
        Ok(Self {
            db,
            thumbs,
            captures,
        })
    }
    fn decode_row(&self, row: &rusqlite::Row) -> rusqlite::Result<Work> {
        let path: String = row.get("path")?;
        let source = Path::new(&path);
        let hash: Option<String> = row.get("hash")?;
        let thumb = hash
            .as_ref()
            .and_then(|h| thumb_path(&self.thumbs, h).ok())
            .filter(|p| p.is_file());
        let issue = if !source.is_file() {
            Some("找不到原图，请重新定位".into())
        } else if hash.is_some()
            && (thumb.is_none() || row.get::<_, i64>("version")? != pixels::VERSION)
        {
            Some("缩略图需要重新生成".into())
        } else {
            row.get("issue")?
        };
        Ok(Work {
            sampler: row.get("version")?,
            id: row.get("id")?,
            added: row.get("added")?,
            name: source
                .file_name()
                .unwrap_or_default()
                .to_string_lossy()
                .into_owned(),
            path,
            hash,
            thumb,
            issue,
            width: row.get("width")?,
            height: row.get("height")?,
            colors: serde_json::from_str(&row.get::<_, String>("colors")?).unwrap_or_default(),
            note: row.get("note")?,
            vision: row
                .get::<_, Option<String>>("vision")?
                .and_then(|s| serde_json::from_str(&s).ok()),
            vision_error: row.get("vision_error")?,
        })
    }
    pub fn get(&self, id: i64) -> Result<Work> {
        Ok(self
            .db
            .query_row("SELECT * FROM works WHERE id=?", [id], |r| {
                self.decode_row(r)
            })?)
    }
    fn list(&self) -> Result<Vec<Work>> {
        let mut query = self.db.prepare("SELECT * FROM works ORDER BY id DESC")?;
        let rows = query.query_map([], |r| self.decode_row(r))?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }
    fn failure(&self, path: &str, description: &str) -> Result<Imported> {
        let id = self.db.query_row(
            "INSERT INTO works(path,issue) VALUES (?1,?2)
            ON CONFLICT(path) WHERE hash IS NULL DO UPDATE SET issue=?2 RETURNING id",
            params![path, description],
            |r| r.get(0),
        )?;
        Ok(Imported {
            item: self.get(id)?,
            duplicate: false,
        })
    }
    pub(crate) fn import(&self, source: &Path, retry: Option<i64>) -> Result<Imported> {
        let path = source.to_str().ok_or("文件名无法识别")?;
        if !supported(source) {
            return Err("文件格式不受支持".into());
        }
        if source.canonicalize().is_ok_and(|p| {
            self.thumbs
                .canonicalize()
                .is_ok_and(|cache| p.starts_with(cache))
        }) {
            return Err("不能导入应用自己的缓存文件".into());
        }
        let previous = retry.map(|id| self.get(id)).transpose()?;
        let (hash, bytes) = match pixels::read(source) {
            Ok(value) => value,
            Err(e) if retry.is_some() => return Err(e.into()),
            Err(e) => return self.failure(path, &e),
        };
        if previous
            .as_ref()
            .and_then(|w| w.hash.as_ref())
            .is_some_and(|old| old != &hash)
        {
            return Err("文件内容不一致，请选择同一张原图。新作品请单独导入。".into());
        }
        let existing: Option<i64> = self
            .db
            .query_row("SELECT id FROM works WHERE hash=?", [&hash], |r| r.get(0))
            .optional()?;
        if let Some(id) = existing {
            let item = self.get(id)?;
            if retry.is_none() && item.issue.is_none() {
                self.db
                    .execute("DELETE FROM works WHERE hash IS NULL AND path=?", [path])?;
                return Ok(Imported {
                    item,
                    duplicate: true,
                });
            }
            if retry.is_some_and(|old| old != id) {
                return Err("这张作品已在收藏中，请直接移除重复的失败记录。".into());
            }
        }
        let image = match pixels::decode(&bytes) {
            Ok(value) => value,
            Err(e) if retry.is_some() => return Err(e.into()),
            Err(e) => return self.failure(path, &e),
        };
        let small = pixels::scaled(&image, 768);
        let colors = serde_json::to_string(&pixels::palette(&small))?;
        let mut tmp = tempfile::NamedTempFile::new_in(&self.thumbs)?;
        tmp.write_all(&pixels::jpeg(&small)?)?;
        tmp.persist(thumb_path(&self.thumbs, &hash)?)?;
        let tx = self.db.unchecked_transaction()?;
        let failed: Option<i64> = tx
            .query_row(
                "SELECT id FROM works WHERE hash IS NULL AND path=?",
                [path],
                |r| r.get(0),
            )
            .optional()?;
        let target = existing.or(retry).or(failed);
        let id = tx.query_row("INSERT INTO works(id,path,hash,width,height,colors,version) VALUES(?1,?2,?3,?4,?5,?6,?7)
            ON CONFLICT(id) DO UPDATE SET path=?2,hash=?3,width=?4,height=?5,colors=?6,version=?7,issue=NULL RETURNING id",
            params![target,path,hash,image.width(),image.height(),colors,pixels::VERSION],|r|r.get(0))?;
        tx.execute("DELETE FROM works WHERE hash IS NULL AND path=?", [path])?;
        tx.commit()?;
        Ok(Imported {
            item: self.get(id)?,
            duplicate: false,
        })
    }
    pub(crate) fn import_clipboard(&self, bytes: &[u8], ext: Option<&str>) -> Result<Imported> {
        let hash = pixels::hash_bytes(bytes)?;
        let _ = pixels::decode(bytes)?;
        let existing: Option<i64> = self
            .db
            .query_row("SELECT id FROM works WHERE hash=?", [&hash], |r| r.get(0))
            .optional()?;
        if let Some(id) = existing {
            let item = self.get(id)?;
            if item.issue.is_none() {
                return Ok(Imported {
                    item,
                    duplicate: true,
                });
            }
        }
        let clean_ext = ext
            .map(|s| s.trim().trim_start_matches('.').to_ascii_lowercase())
            .filter(|s| TYPES.iter().any(|t| t == s))
            .unwrap_or_else(|| "png".into());
        fs::create_dir_all(&self.captures)?;
        let ts = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default()
            .as_secs();
        let mut target = self
            .captures
            .join(format!("capture-{ts}-{}.{clean_ext}", &hash[..8]));
        let mut seq = 1usize;
        while target.exists() {
            target = self
                .captures
                .join(format!("capture-{ts}-{}-{seq}.{clean_ext}", &hash[..8]));
            seq += 1;
        }
        let mut tmp = tempfile::NamedTempFile::new_in(&self.captures)?;
        tmp.write_all(bytes)?;
        tmp.as_file().sync_all()?;
        tmp.persist(&target).map_err(|e| e.error)?;
        self.import(&target, None)
    }

    fn remove(&self, id: i64) -> Result<()> {
        let item = self.get(id)?;
        self.db.execute("DELETE FROM works WHERE id=?", [id])?;
        if let Some(path) = item.thumb {
            // 只能移除本应用按哈希命名的缓存，不对来源路径执行写操作。
            if let Err(e) = fs::remove_file(path) {
                if e.kind() != std::io::ErrorKind::NotFound {
                    return Err("记录已移除，缩略图清理失败".into());
                }
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests;

async fn background<T: Send + 'static>(
    task: impl FnOnce() -> Result<T> + Send + 'static,
) -> std::result::Result<T, String> {
    tauri::async_runtime::spawn_blocking(task)
        .await
        .map_err(|_| "处理失败，请重试".to_owned())?
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn pick_images(window: tauri::Window, mode: String) -> Vec<PathBuf> {
    let dialog = rfd::AsyncFileDialog::new().set_parent(&window);
    if mode == "folder" {
        return dialog
            .pick_folder()
            .await
            .into_iter()
            .map(|f| f.path().to_owned())
            .collect();
    }
    let dialog = dialog.add_filter("图片", &TYPES);
    if mode == "locate" {
        return dialog
            .pick_file()
            .await
            .into_iter()
            .map(|f| f.path().to_owned())
            .collect();
    }
    dialog
        .pick_files()
        .await
        .unwrap_or_default()
        .into_iter()
        .map(|f| f.path().to_owned())
        .collect()
}

#[derive(Serialize, Default)]
pub struct Scan {
    files: Vec<PathBuf>,
    skipped: usize,
}

fn scan(paths: Vec<PathBuf>) -> Scan {
    let mut result = Scan::default();
    for path in paths {
        if !path.is_dir() {
            if supported(&path) {
                result.files.push(path);
            } else {
                result.skipped += 1;
            }
            continue;
        }
        for entry in WalkDir::new(path).follow_links(false).sort_by_file_name() {
            match entry {
                Ok(e) if e.file_type().is_file() && supported(e.path()) => {
                    result.files.push(e.into_path())
                }
                Ok(e) if e.file_type().is_dir() => (),
                _ => result.skipped += 1,
            }
        }
    }
    result
}

#[tauri::command]
pub async fn scan_images(paths: Vec<PathBuf>) -> std::result::Result<Scan, String> {
    background(move || Ok(scan(paths))).await
}

#[tauri::command]
pub async fn import_image(
    app: AppHandle,
    path: PathBuf,
    retry: Option<i64>,
) -> std::result::Result<Imported, String> {
    background(move || Library::from_app(&app)?.import(&path, retry)).await
}

#[tauri::command]
pub async fn import_clipboard_image(
    app: AppHandle,
    bytes: Vec<u8>,
    ext: Option<String>,
) -> std::result::Result<Imported, String> {
    background(move || Library::from_app(&app)?.import_clipboard(&bytes, ext.as_deref())).await
}

#[tauri::command]
pub async fn list_images(app: AppHandle) -> std::result::Result<Vec<Work>, String> {
    background(move || Library::from_app(&app)?.list()).await
}

#[tauri::command]
pub async fn remove_image(app: AppHandle, id: i64) -> std::result::Result<(), String> {
    background(move || Library::from_app(&app)?.remove(id)).await
}

#[tauri::command]
pub async fn save_note(app: AppHandle, id: i64, note: String) -> std::result::Result<Work, String> {
    background(move || {
        let lib = Library::from_app(&app)?;
        lib.db
            .execute("UPDATE works SET note=?1 WHERE id=?2", params![note, id])?;
        lib.get(id)
    })
    .await
}

#[tauri::command]
pub async fn preview_image(app: AppHandle, id: i64) -> std::result::Result<String, String> {
    background(move || {
        let item = Library::from_app(&app)?.get(id)?;
        let (hash, bytes) = pixels::read(Path::new(&item.path))?;
        if Some(hash) != item.hash {
            return Err("原图已变动，当前展示缓存缩略图".into());
        }
        let image = pixels::decode(&bytes)?;
        Ok(format!(
            "data:image/jpeg;base64,{}",
            STANDARD.encode(pixels::jpeg(&pixels::scaled(&image, 2048))?)
        ))
    })
    .await
}
