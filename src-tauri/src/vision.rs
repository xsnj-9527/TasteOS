use crate::history::Attempt;
use crate::library::{Library, Result, Work};
use base64::{engine::general_purpose::STANDARD, Engine};
use reqwest::{redirect::Policy, Client};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::time::Duration;

const HOST: &str = "http://127.0.0.1:11434/api";
use crate::aesthetic::schema;
pub use crate::aesthetic::{parse, OUTPUT, PROMPT, PROMPT_VERSION, VERSION};

#[derive(Serialize, Deserialize, Debug, Clone)]
pub struct Observation {
    pub model: String,
    pub digest: String,
    pub version: u32,
    pub fields: Value,
    #[serde(default = "local_provider")]
    pub provider: String,
}
fn local_provider() -> String {
    "ollama".into()
}

pub fn safe_model(model: &str) -> bool {
    !model.is_empty()
        && model.len() <= 100
        && !model.to_lowercase().contains("cloud")
        && model
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || b"._-/:".contains(&c))
}

pub async fn local_digest(client: &Client, model: &str) -> Result<String> {
    if !safe_model(model) {
        return Err("仅允许本机已安装的模型名称".into());
    }
    let tags: Value = client
        .get(format!("{HOST}/tags"))
        .timeout(Duration::from_secs(5))
        .send()
        .await
        .map_err(|_| "无法连接本机 Ollama，请在项目目录运行 npm run vision 后重试")?
        .error_for_status()?
        .json()
        .await?;
    let entry = tags["models"]
        .as_array()
        .and_then(|items| items.iter().find(|m| m["name"] == model))
        .ok_or("未发现该模型，请核对 ollama list 中带标签的本机名称")?;
    let info: Value = client
        .post(format!("{HOST}/show"))
        .json(&json!({"model":model}))
        .send()
        .await?
        .error_for_status()?
        .json()
        .await?;
    local_capability(entry, &info)
}

fn local_capability(entry: &Value, info: &Value) -> Result<String> {
    for value in [entry, info] {
        if !value["remote_model"].is_null() || !value["remote_host"].is_null() {
            return Err("不能使用云端模型".into());
        }
    }
    if !info["capabilities"]
        .as_array()
        .is_some_and(|list| list.iter().any(|c| c == "vision"))
    {
        return Err("该本地模型未声明视觉能力，请更换视觉模型".into());
    }
    Ok(entry["digest"]
        .as_str()
        .filter(|d| !d.is_empty())
        .ok_or("无法识别本机模型版本")?
        .to_owned())
}

pub async fn local(
    lib: Library,
    item: &Work,
    request: &mut Attempt<'_>,
) -> Result<(Observation, bool)> {
    let client = client()?;
    let model = request.model.to_owned();
    let digest = local_digest(&client, &model).await?;
    request.revision = digest.clone();
    if let Some(cached) = lib.cached(item, request)? {
        return Ok((cached, true));
    }
    let thumb = std::fs::read(item.thumb.as_ref().ok_or("请先恢复缩略图")?)?;
    let payload = json!({
        "model":model, "stream":false, "think":false, "format":schema(),
        "options":{"temperature":0,"num_predict":OUTPUT,"num_ctx":8192},
        "messages":[{"role":"user",
            "content":PROMPT,
            "images":[STANDARD.encode(thumb)]}]
    });
    let response = client
        .post(format!("{HOST}/chat"))
        .json(&payload)
        .send()
        .await
        .map_err(|_| "本地模型超时或中断，请重试")?;
    if !response.status().is_success() {
        return Err(format!(
            "本地分析失败（{}），请检查模型和可用内存",
            response.status()
        )
        .into());
    }
    let data: Value = response.json().await.map_err(|_| "无法读取本地模型输出")?;
    request.usage = Some(
        json!({"input":data["prompt_eval_count"].as_u64(),"output":data["eval_count"].as_u64(),"highCny":0}),
    );
    let fields = parse(
        data["message"]["content"]
            .as_str()
            .ok_or("本地模型未返回结果")?,
    )?;
    Ok((
        Observation {
            provider: local_provider(),
            model,
            digest,
            version: VERSION,
            fields,
        },
        false,
    ))
}

pub fn client() -> Result<Client> {
    Ok(Client::builder()
        .no_proxy()
        .redirect(Policy::none())
        .retry(reqwest::retry::never())
        .connect_timeout(Duration::from_secs(5))
        .timeout(Duration::from_secs(180))
        .build()?)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_verified_visual_models_receive_pixels() {
        let entry = json!({"digest":"version"});
        assert!(local_capability(&entry, &json!({"capabilities":["completion"]})).is_err());
        assert!(local_capability(&entry, &json!({})).is_err());
        assert!(local_capability(
            &entry,
            &json!({"capabilities":["vision"],"remote_host":"cloud"})
        )
        .is_err());
        assert_eq!(
            local_capability(&entry, &json!({"capabilities":["vision"]})).unwrap(),
            "version"
        );
    }
    #[test]
    fn rejects_remote_and_incomplete_results() {
        assert!(!safe_model("qwen:cloud"));
        assert!(safe_model("qwen3.5:9b"));
        assert!(parse("{}").is_err());
        assert!(parse("不是 JSON").is_err());
        assert!(parse(&crate::aesthetic::fixture().to_string()).is_ok());
    }
}
