use super::*;
use std::path::Path;

fn configured_account() -> Result<String> {
    Ok(std::env::var("TASTEOS_ACCOUNT").map_err(|_| "请设置 TasteOS 账号标签")?)
}

#[test]
#[ignore = "仅在明确授权 30 张许可样本及本批预算后执行，会产生费用"]
fn m31_deepseek_benchmark() -> Result<()> {
    use std::{fs::OpenOptions, io::Write};
    if std::env::var("TASTEOS_M31_CONFIRM").as_deref() != Ok("deepseek-flash:v4:30:90fen")
        || FEN != 3
        || OUTPUT != 1600
        || VERSION != 4
        || vision::PROMPT_VERSION != 4
    {
        return Err("需确认当前任务的 30 张范围和 90 分预算".into());
    }
    let account = configured_account()?;
    let credential = Vault::new("studio.tasteos.desktop", &account)?;
    let config = Config {
        provider: "deepseek".into(),
        model: FLASH.into(),
        account,
    };
    let dir = tempfile::tempdir()?;
    let lib = Library::open(dir.path())?;
    let records = include_str!("../../../docs/m25-local.jsonl");
    // 锁定已授权的清单和顺序，不接受目录新增的图片。
    let manifest = records.replace("\r\n", "\n");
    assert_eq!(
        Sha256::digest(manifest.as_bytes())
            .iter()
            .map(|b| format!("{b:02x}"))
            .collect::<String>(),
        "97237e246c8b06339ec408e224d2df8284cc8f78c7301f9edf02a6e90caecee8"
    );
    let mut works = Vec::new();
    let mut targets = Vec::new();
    for line in manifest.lines() {
        let row: Value = serde_json::from_str(line)?;
        let name = row["sample"].as_str().ok_or("缺样本名")?;
        if Path::new(name).file_name().and_then(|v| v.to_str()) != Some(name) {
            return Err("仅接受样本文件名".into());
        }
        let path = Path::new("../tests/fixtures/m25").join(name);
        let item = lib.import(&path, None)?.item;
        let hash = item.hash.clone().ok_or("样本读取失败")?;
        if hash != row["hash"] || item.sampler != 1 {
            return Err("基准图或采样版本有变化".into());
        }
        targets.push(Target { id: item.id, hash });
        works.push((name.to_owned(), item));
    }
    assert_eq!(works.len(), 30);
    // 仅允许在人工核对已有记录的摘要后继续。已尝试的作品（包括失败）不再授权。
    let path = Path::new("target/m31-v4.jsonl");
    let mut offset = 0;
    let mut previous_ms = 0;
    let mut spent = 0.0;
    if let Ok(expected) = std::env::var("TASTEOS_M31_PREFIX_SHA256") {
        let prefix = std::fs::read_to_string(path)?;
        let digest = Sha256::digest(prefix.as_bytes())
            .iter()
            .map(|b| format!("{b:02x}"))
            .collect::<String>();
        assert_eq!(expected.to_lowercase(), digest);
        assert!(prefix.ends_with('\n'));
        for line in prefix.lines() {
            let row: Value = serde_json::from_str(line)?;
            assert_eq!(row["sample"], works[offset].0);
            assert_eq!(row["hash"], targets[offset].hash);
            assert_eq!(row["schema"], VERSION);
            assert_eq!(row["prompt"], vision::PROMPT_VERSION);
            previous_ms = row["elapsedMs"].as_u64().ok_or("缺少批次用时")?;
            spent += row["usage"]["highCny"]
                .as_f64()
                .unwrap_or(FEN as f64 / 100.0);
            offset += 1;
        }
        assert!(offset > 0 && offset < works.len());
        targets.drain(..offset);
    }
    let grants = Grants::default();
    let token = grants.open(&lib, config, targets, (30 - offset) * FEN, true)?;
    let started = Instant::now();
    let data =
        tauri::async_runtime::block_on(official(&credential, None, Some((&grants, &token))))?;
    let revision = capability(&data)?;
    let model = data["data"]
        .as_array()
        .unwrap()
        .iter()
        .find(|m| m["id"] == FLASH)
        .unwrap();
    if !matches!(
        model["name"].as_str(),
        Some("DeepSeek-V4.1-Flash" | "DeepSeek-V4.1-Flash-1214")
    ) || (!revision.is_empty() && !revision.ends_with("1214"))
    {
        return Err("模型版本已变化，未发送图片".into());
    }
    let batch = grants.access(&token, |b| {
        b.metadata = Some(Ok(revision));
        Ok(b.id.clone())
    })?;
    let mut out = OpenOptions::new()
        .append(true)
        .create_new(offset == 0)
        .open(path)?;
    for (index, (name, item)) in works.iter().enumerate().skip(offset) {
        if spent + FEN as f64 / 100.0 > 0.9000001 {
            return Err("预算不足，已中止".into());
        }
        let (hash, checksum) = grants.access(&token, |b| b.take(item.id))?;
        assert_eq!(Some(&hash), item.hash.as_ref());
        let mut attempt = Attempt {
            provider: "deepseek",
            model: FLASH,
            batch: &batch,
            position: index + 1,
            revision: String::new(),
            usage: None,
            elapsed_ms: 0,
        };
        let timer = Instant::now();
        let result = tauri::async_runtime::block_on(cloud_image(
            Library::open(dir.path())?,
            &credential,
            &grants,
            &token,
            item,
            checksum,
            &mut attempt,
        ));
        let ms = timer.elapsed().as_millis() as u64;
        attempt.elapsed_ms = previous_ms + started.elapsed().as_millis() as u64;
        let row = json!({"sample":name,"hash":hash,"sampler":item.sampler,"prompt":vision::PROMPT_VERSION,"schema":VERSION,
            "ms":ms,"elapsedMs":attempt.elapsed_ms,"usage":attempt.usage,"modelName":model["name"],
            "result":result.as_ref().ok().map(|(r,_)|r),"error":result.as_ref().err().map(|e|e.to_string())});
        writeln!(out, "{row}")?;
        out.flush()?;
        lib.finish(item, &attempt, ms, result)?;
        println!("{} / 30　{name}　{ms} ms　{}", index + 1, row["error"]);
        spent += row["usage"]["highCny"]
            .as_f64()
            .ok_or("未返回用量，已中止后续发送")?;
        if !attempt.revision.is_empty() && !attempt.revision.ends_with("1214") {
            return Err("模型变化，已中止".into());
        }
    }
    grants.revoke();
    Ok(())
}

#[test]
#[ignore = "只在明确要求测试官方连接时执行，不附带图片"]
fn deepseek_connection() -> Result<()> {
    if std::env::var("TASTEOS_CHECK_MODELS").as_deref() != Ok("yes") {
        return Err("请先明确启用模型清单检查".into());
    }
    let credential = Vault::new("studio.tasteos.desktop", &configured_account()?)?;
    let data = tauri::async_runtime::block_on(official(&credential, None, None))?;
    let version = capability(&data)?;
    let model = data["data"]
        .as_array()
        .unwrap()
        .iter()
        .find(|m| m["id"] == FLASH)
        .unwrap();
    println!(
        "视觉能力可用，别名 {FLASH}，服务展示名称 {}，精确版本 {}",
        model["name"],
        if version.is_empty() {
            "未知"
        } else {
            &version
        }
    );
    Ok(())
}

#[test]
fn scope_is_one_use_and_revocable() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let lib = Library::open(dir.path())?;
    let item = lib
        .import(Path::new("../tests/fixtures/m25/poster-0.png"), None)?
        .item;
    let config = Config {
        provider: "deepseek".into(),
        model: FLASH.into(),
        account: "default".into(),
    };
    let grants = Grants::default();
    let target = || Target {
        id: item.id,
        hash: item.hash.clone().unwrap(),
    };
    let open = |cost, confirmed| grants.open(&lib, config.clone(), vec![target()], cost, confirmed);
    assert!(open(FEN, false).is_err());
    assert!(open(0, true).is_err());
    assert!(open(FEN + 1, true).is_err());
    assert!(grants
        .open(
            &lib,
            config.clone(),
            vec![target(), target()],
            2 * FEN,
            true
        )
        .is_err());
    let oversized = (0..=MAX_IMAGES).map(|_| target()).collect();
    assert!(grants
        .open(
            &lib,
            config.clone(),
            oversized,
            (MAX_IMAGES + 1) * FEN,
            true
        )
        .is_err());
    let bad = Config {
        provider: "https://example.test".into(),
        ..config.clone()
    };
    assert!(grants.open(&lib, bad, vec![target()], FEN, true).is_err());
    let token = open(FEN, true)?;
    assert!(grants.access("invalid", |b| b.take(item.id)).is_err());
    assert!(grants.access(&token, |b| b.take(item.id + 1)).is_err());
    let (_, checksum) = grants.access(&token, |b| b.take(item.id))?;
    assert_eq!(checksum, Sha256::digest(thumb(&item)?).to_vec());
    assert!(grants.access(&token, |b| b.take(item.id)).is_err());
    let token = open(FEN, true)?;
    grants.revoke();
    assert!(grants.access(&token, |b| b.take(item.id)).is_err());
    let expired = open(FEN, true)?;
    grants.access(&expired, |b| {
        b.expires = Instant::now();
        Ok(())
    })?;
    assert!(grants.access(&expired, |b| b.take(item.id)).is_err());
    Ok(())
}

#[test]
fn official_payload_and_capabilities() -> Result<()> {
    assert_eq!(revision("deepseek-v4-flash"), None);
    assert_eq!(
        revision("DeepSeek-V4.1-Flash-1214").as_deref(),
        Some("DeepSeek-V4.1-Flash-1214")
    );
    assert!(capability(&json!({"data":[{"id":FLASH,"input_modalities":["text"]}]})).is_err());
    assert!(capability(&json!({"data":[{"id":"other","input_modalities":["image"]}]})).is_err());
    assert_eq!(
        capability(&json!({"data":[{"id":FLASH,"input_modalities":["text","image"]}]}))?,
        ""
    );
    let value = body(b"jpeg");
    assert_eq!(value["model"], FLASH);
    assert_eq!(value["max_tokens"], 1600);
    assert_eq!(
        value["messages"],
        json!([{"role":"user","content":[
            {"type":"text","text":analysis_plan().prompt},
            {"type":"image_url","image_url":{"url":"data:image/jpeg;base64,anBlZw==","detail":"original"}}
        ]}])
    );
    assert_eq!(analysis_plan().fen, 3);
    Ok(())
}

#[test]
fn offline_and_timeout_messages_do_not_expose_requests() -> Result<()> {
    // 仅在本机回环端口模拟无应答与连接关闭，不使用凭据或图片。
    let listener = std::net::TcpListener::bind("127.0.0.1:0")?;
    let url = format!("http://{}/test", listener.local_addr()?);
    let client = vision::client()?;
    let timeout = tauri::async_runtime::block_on(async {
        client
            .get(&url)
            .timeout(Duration::from_millis(150))
            .send()
            .await
    })
    .unwrap_err();
    assert!(network_error(timeout).contains("超时"));
    drop(listener);
    let failed =
        tauri::async_runtime::block_on(async { client.get(&url).send().await }).unwrap_err();
    assert_eq!(
        network_error(failed),
        "无法连接 DeepSeek 官方服务，请检查网络"
    );
    Ok(())
}

#[test]
fn fixture_keeps_usage_even_when_output_is_invalid() -> Result<()> {
    let mut attempt = Attempt {
        provider: "deepseek",
        model: FLASH,
        revision: String::new(),
        position: 1,
        batch: "test",
        usage: None,
        elapsed_ms: 15,
    };
    let fields = crate::aesthetic::fixture();
    let mut response = json!({"model":"deepseek-v4.1-flash-1214","usage":{"prompt_tokens":1300,"completion_tokens":125,
       "prompt_cache_hit_tokens":100},"choices":[{"finish_reason":"stop","message":{"content":fields.to_string()}}]});
    let valid = decode(&response, &mut attempt)?;
    assert_eq!(valid.digest, "deepseek-v4.1-flash-1214");
    assert_eq!(valid.fields, fields);
    assert_eq!(attempt.usage.as_ref().unwrap()["highCny"], 0.003404);
    for s in [
        "not json".into(),
        "{}".into(),
        fields.to_string().replace("image-1", "image-2"),
        fields.to_string().replace("mixed", "bogus"),
    ] {
        response["choices"][0]["message"]["content"] = json!(s);
        attempt.usage = None;
        assert!(decode(&response, &mut attempt).is_err());
        assert_eq!(attempt.usage.as_ref().unwrap()["output"], 125);
    }
    Ok(())
}
