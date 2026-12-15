//! 仅允许官方 HTTPS 端点。授权只保存在当前进程，按作品和缩略图内容一次性消耗。
use crate::{
    credentials::Vault,
    history::Attempt,
    library::{Library, Result, Work},
    vision::{self, Observation, OUTPUT, PROMPT, VERSION},
};
use base64::{engine::general_purpose::STANDARD, Engine};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    sync::Mutex,
    time::{Duration, Instant},
};
use tauri::{AppHandle, State};
use uuid::Uuid;

const API: &str = "https://api.deepseek.com";
const FLASH: &str = "deepseek-flash";
const MAX_IMAGES: usize = 30;
// 图片 1024 + 九维要求与词表预留 5000，按高峰未命中和最大输出估算，向上取整到分。
const FEN: usize = ((1024 + 5000) * 2 + OUTPUT * 8).div_ceil(10000);

#[derive(Deserialize)]
pub struct Target {
    id: i64,
    hash: String,
}

#[derive(Deserialize, Clone)]
pub struct Config {
    provider: String,
    model: String,
    account: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Plan {
    prompt: &'static str,
    fen: usize,
    max_images: usize,
    output: usize,
    alias: &'static str,
    capabilities: Value,
}

#[tauri::command]
pub fn analysis_plan() -> Plan {
    Plan {
        prompt: PROMPT,
        fen: FEN,
        max_images: MAX_IMAGES,
        output: OUTPUT,
        alias: FLASH,
        capabilities: json!({
            "deepseek":{"image":true,"multiple":true,"structured":true,"address":API},
            "ollama":{"image":"detect","multiple":false,"structured":true,"address":"http://127.0.0.1:11434"}
        }),
    }
}

struct Batch {
    token: String,
    id: String,
    started: Instant,
    config: Config,
    pending: HashMap<i64, (String, Vec<u8>)>,
    used: usize,
    expires: Instant,
    metadata: Option<std::result::Result<String, String>>,
}

impl Batch {
    fn take(&mut self, id: i64) -> Result<(String, Vec<u8>)> {
        let entry = self.pending.remove(&id).ok_or("不在本批范围内或已处理")?;
        self.used += 1;
        Ok(entry)
    }
}

#[derive(Default)]
pub struct Grants(Mutex<Option<Batch>>);

fn thumb(work: &Work) -> Result<Vec<u8>> {
    let data = std::fs::read(work.thumb.as_ref().ok_or("缺少缩略图")?)?;
    if data.len() > 4 * 1024 * 1024 || !data.starts_with(&[0xff, 0xd8]) {
        return Err("缩略图无效，请重新生成".into());
    }
    Ok(data)
}

impl Grants {
    fn open(
        &self,
        lib: &Library,
        config: Config,
        targets: Vec<Target>,
        budget: usize,
        confirmed: bool,
    ) -> Result<String> {
        if !confirmed || targets.is_empty() {
            return Err("请确认作品范围".into());
        }
        match config.provider.as_str() {
            "deepseek" if config.model == FLASH => {
                if targets.len() > MAX_IMAGES || budget != targets.len() * FEN {
                    return Err("请重新核对本批预算和张数".into());
                }
            }
            "ollama" if vision::safe_model(&config.model) => (),
            _ => return Err("不支持该服务或模型".into()),
        }
        let mut pending = HashMap::new();
        for target in targets {
            let work = lib.get(target.id)?;
            if work.hash.as_ref() != Some(&target.hash) || pending.contains_key(&target.id) {
                return Err("作品已变化或范围重复，请重新选择".into());
            }
            let checksum = if config.provider == "deepseek" {
                Sha256::digest(thumb(&work)?).to_vec()
            } else {
                vec![]
            };
            pending.insert(target.id, (target.hash, checksum));
        }
        let token = Uuid::new_v4().to_string();
        *self.0.lock().unwrap() = Some(Batch {
            config,
            token: token.clone(),
            id: Uuid::new_v4().to_string(),
            started: Instant::now(),
            pending,
            used: 0,
            expires: Instant::now() + Duration::from_secs(3600),
            metadata: None,
        });
        Ok(token)
    }
    fn access<T>(&self, token: &str, f: impl FnOnce(&mut Batch) -> Result<T>) -> Result<T> {
        let mut guard = self.0.lock().unwrap();
        let batch = guard
            .as_mut()
            .filter(|b| b.token == token && Instant::now() < b.expires)
            .ok_or("授权已撤回或过期")?;
        f(batch)
    }
    fn revoke(&self) {
        *self.0.lock().unwrap() = None
    }
}

fn vault(app: &AppHandle, account: &str) -> Result<Vault> {
    Vault::new(&app.config().identifier, account)
}

#[tauri::command]
pub fn key_status(app: AppHandle, account: String) -> std::result::Result<bool, String> {
    vault(&app, &account)
        .and_then(|v| v.read())
        .map(|v| v.is_some())
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn update_key(
    app: AppHandle,
    account: String,
    key: Option<String>,
    grants: State<Grants>,
) -> std::result::Result<(), String> {
    grants.revoke();
    vault(&app, &account)
        .and_then(|v| match key {
            Some(s) => v.write(s),
            None => v.delete(),
        })
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn revoke_batch(grants: State<Grants>) {
    grants.revoke()
}

#[tauri::command]
pub async fn begin_batch(
    app: AppHandle,
    grants: State<'_, Grants>,
    config: Config,
    targets: Vec<Target>,
    budget: usize,
    confirmed: bool,
) -> std::result::Result<String, String> {
    if config.provider == "deepseek" && !key_status(app.clone(), config.account.clone())? {
        return Err("请先在模型设置保存密钥".into());
    }
    Library::from_app(&app)
        .and_then(|lib| grants.open(&lib, config, targets, budget, confirmed))
        .map_err(|e| e.to_string())
}

fn revision(name: &str) -> Option<String> {
    let (_, suffix) = name.rsplit_once('-')?;
    (name.len() < 100
        && name.to_ascii_lowercase().contains("flash")
        && suffix.len() >= 4
        && suffix.bytes().all(|c| c.is_ascii_digit()))
    .then(|| name.to_owned())
}

fn capability(data: &Value) -> Result<String> {
    let found = data["data"]
        .as_array()
        .and_then(|models| models.iter().find(|m| m["id"] == FLASH))
        .ok_or("账号没有可用的 deepseek-flash")?;
    if !found["input_modalities"]
        .as_array()
        .is_some_and(|m| m.iter().any(|v| v == "image"))
    {
        return Err("未确认图片输入能力，已阻止发送".into());
    }
    Ok(found["version"]
        .as_str()
        .filter(|s| !s.is_empty() && s.len() < 100 && *s != FLASH)
        .map(String::from)
        .or_else(|| found["name"].as_str().and_then(revision))
        .unwrap_or_default())
}

fn body(bytes: &[u8]) -> Value {
    json!({"model":FLASH,"max_tokens":OUTPUT,"thinking":{"type":"disabled"},"temperature":0,
        "response_format":{"type":"json_object"},"stream":false,
        "messages":[{"role":"user","content":[{"type":"text","text":PROMPT},
            {"type":"image_url","image_url":{"url":format!("data:image/jpeg;base64,{}",STANDARD.encode(bytes)),"detail":"original"}}]}]})
}

fn network_error(e: reqwest::Error) -> &'static str {
    if e.is_timeout() {
        "DeepSeek 请求超时，请核对账单再手动重试"
    } else {
        "无法连接 DeepSeek 官方服务，请检查网络"
    }
}

async fn official(
    credential: &Vault,
    payload: Option<Value>,
    guard: Option<(&Grants, &str)>,
) -> Result<Value> {
    let client = vision::client()?;
    let request = if let Some(content) = payload {
        client
            .post(format!("{API}/chat/completions"))
            .json(&content)
    } else {
        client
            .get(format!("{API}/models"))
            .timeout(Duration::from_secs(12))
    };
    let mut request = request.build()?;
    if request.url().scheme() != "https"
        || request.url().host_str() != Some("api.deepseek.com")
        || request.url().port().is_some()
    {
        return Err("服务地址不匹配".into());
    }
    if let Some((permissions, token)) = guard {
        permissions.access(token, |_| Ok(()))?;
    }
    let secret = credential.read()?.ok_or("未配置专用密钥")?;
    let header = zeroize::Zeroizing::new(format!("Bearer {}", secret.as_str()));
    let mut auth = reqwest::header::HeaderValue::from_str(&header).map_err(|_| "密钥格式无效")?;
    auth.set_sensitive(true);
    request
        .headers_mut()
        .insert(reqwest::header::AUTHORIZATION, auth);
    if let Some((permissions, token)) = guard {
        permissions.access(token, |_| Ok(()))?;
    }
    let response = client.execute(request).await.map_err(network_error)?;
    if !response.status().is_success() {
        return Err(match response.status().as_u16() {
            401 | 403 => "密钥无效或没有权限",
            402 => "余额不足",
            429 => "服务限流，请稍后手动重试",
            _ => "DeepSeek 请求失败，未自动重试",
        }
        .into());
    }
    response
        .json()
        .await
        .map_err(|_| "服务返回了无效 JSON".into())
}

#[tauri::command]
pub async fn test_model(app: AppHandle, config: Config) -> std::result::Result<String, String> {
    let version = match config.provider.as_str() {
        "deepseek" if config.model == FLASH => official(
            &vault(&app, &config.account).map_err(|e| e.to_string())?,
            None,
            None,
        )
        .await
        .and_then(|v| capability(&v)),
        "ollama" => {
            vision::local_digest(
                &vision::client().map_err(|_| "本地连接初始化失败")?,
                &config.model,
            )
            .await
        }
        _ => Err("服务或模型不匹配".into()),
    }
    .map_err(|e| e.to_string())?;
    Ok(if version.is_empty() {
        "视觉能力可用 · 版本未知".into()
    } else {
        format!(
            "视觉能力可用 · {}",
            version.chars().take(48).collect::<String>()
        )
    })
}

fn decode(data: &Value, attempt: &mut Attempt) -> Result<Observation> {
    if let (Some(input), Some(output)) = (
        data["usage"]["prompt_tokens"].as_u64(),
        data["usage"]["completion_tokens"].as_u64(),
    ) {
        let hits = data["usage"]["prompt_cache_hit_tokens"]
            .as_u64()
            .unwrap_or(0)
            .min(input);
        let high = ((input - hits) as f64 * 2.0 + hits as f64 * 0.04 + output as f64 * 8.0) / 1e6;
        attempt.usage = Some(
            json!({"input":input,"output":output,"hits":hits,"highCny":high,
            "reportedModel":data["model"].as_str(),"created":data["created"].as_u64()}),
        );
    }
    if let Some(actual) = data["model"].as_str().and_then(revision) {
        attempt.revision = actual;
    }
    let choice = &data["choices"][0];
    if choice["finish_reason"] != "stop" {
        return Err("模型未完整输出，请手动重试".into());
    }
    let fields = vision::parse(
        choice["message"]["content"]
            .as_str()
            .ok_or("模型未返回可用的观察")?,
    )?;
    Ok(Observation {
        model: FLASH.into(),
        provider: "deepseek".into(),
        digest: attempt.revision.clone(),
        version: VERSION,
        fields,
    })
}

async fn cloud_image(
    lib: Library,
    credential: &Vault,
    grants: &Grants,
    token: &str,
    item: &Work,
    checksum: Vec<u8>,
    attempt: &mut Attempt<'_>,
) -> Result<(Observation, bool)> {
    let metadata = grants.access(token, |b| Ok(b.metadata.clone()))?;
    attempt.revision = if let Some(value) = metadata {
        value?
    } else {
        // 同批能力检查失败时也保留状态，避免断网时逐张重发检查。
        let version = official(credential, None, Some((grants, token)))
            .await
            .and_then(|data| capability(&data))
            .map_err(|e| e.to_string());
        grants.access(token, |b| {
            b.metadata = Some(version.clone());
            Ok(())
        })?;
        version?
    };
    if let Some(cached) = lib.cached(item, attempt)? {
        return Ok((cached, true));
    }
    let bytes = thumb(item)?;
    if Sha256::digest(&bytes).to_vec() != checksum {
        return Err("缩略图已变化，未发送".into());
    }
    let data = official(credential, Some(body(&bytes)), Some((grants, token))).await?;
    Ok((decode(&data, attempt)?, false))
}

#[tauri::command]
pub async fn analyze_image(
    app: AppHandle,
    grants: State<'_, Grants>,
    token: String,
    id: i64,
) -> std::result::Result<Work, String> {
    let (config, hash, checksum, position, batch, started) = grants
        .access(&token, |b| {
            let (hash, checksum) = b.take(id)?;
            Ok((
                b.config.clone(),
                hash,
                checksum,
                b.used,
                b.id.clone(),
                b.started,
            ))
        })
        .map_err(|e| e.to_string())?;
    let lib = Library::from_app(&app).map_err(|e| e.to_string())?;
    let item = lib.get(id).map_err(|e| e.to_string())?;
    if item.hash.as_ref() != Some(&hash) || item.thumb.is_none() {
        return Err("图片已变化，请重新选择".into());
    }
    let mut attempt = Attempt {
        provider: &config.provider,
        model: &config.model,
        revision: String::new(),
        batch: &batch,
        elapsed_ms: 0,
        position,
        usage: None,
    };
    let timer = Instant::now();
    let result = if config.provider == "ollama" {
        vision::local(lib, &item, &mut attempt).await
    } else {
        cloud_image(
            lib,
            &vault(&app, &config.account).map_err(|e| e.to_string())?,
            &grants,
            &token,
            &item,
            checksum,
            &mut attempt,
        )
        .await
    };
    attempt.elapsed_ms = started.elapsed().as_millis() as u64;
    Library::from_app(&app)
        .and_then(|l| l.finish(&item, &attempt, timer.elapsed().as_millis() as u64, result))
        .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests;
