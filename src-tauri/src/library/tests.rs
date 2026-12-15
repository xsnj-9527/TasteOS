use super::*;
use image::{Rgb, RgbImage};

#[test]
fn m25_upgrade_preserves_review_and_separates_new_evidence() -> Result<()> {
    use serde_json::{json, Value};
    let dir = tempfile::tempdir()?;
    let lib = Library::open(dir.path())?;
    let old: Value = serde_json::from_str(
        include_str!("../../../docs/m25-deepseek.jsonl")
            .lines()
            .find(|s| s.contains("web-0.png"))
            .unwrap(),
    )?;
    let item = lib
        .import(Path::new("../tests/fixtures/m25/web-0.png"), None)?
        .item;
    assert_eq!(item.hash.as_deref(), old["hash"].as_str());
    let bytes = old["result"].to_string();
    lib.db
        .execute_batch("DROP VIEW feature_evidence; PRAGMA user_version=25;")?;
    lib.db.execute(
        "UPDATE works SET vision=?,note='留存测试' WHERE id=?",
        params![bytes, item.id],
    )?;
    lib.db.execute("INSERT INTO observations(work_id,hash,sampler,provider,model,revision,prompt,schema_v,created,batch,position,result)
        VALUES(?1,?2,1,'deepseek','deepseek-flash','',2,2,123,'baseline',1,?3)",params![item.id,item.hash,bytes])?;
    let id = lib.db.last_insert_rowid();
    lib.review(id, "有依据", "纠正", "照片是网页中的素材")?;
    drop(lib);
    let lib = Library::open(dir.path())?;
    let first = lib.get(item.id)?;
    assert_eq!(first.vision.unwrap().version, 2);
    assert_eq!(lib.history()?.len(), 1);
    let mut attempt = local_attempt();
    attempt.revision = "test-version".into();
    let mut obs = Observation {
        provider: "ollama".into(),
        model: attempt.model.into(),
        version: crate::vision::VERSION,
        digest: attempt.revision.clone(),
        fields: crate::aesthetic::fixture(),
    };
    obs.fields["medium"]["tags"] = json!(["web"]);
    obs.fields["medium"]["materials"] = json!(["photo"]);
    let mut missing = obs.clone();
    missing.fields.as_object_mut().unwrap().remove("density");
    let failed = lib.finish(&item, &attempt, 1, Ok((missing, false)))?;
    assert_eq!(failed.vision.unwrap().version, 2);
    assert!(failed.vision_error.is_some());
    assert!(lib.cached(&item, &attempt)?.is_none());
    lib.finish(&item, &attempt, 3, Ok((obs, false)))?;
    assert!(lib.cached(&item, &attempt)?.is_some());
    lib.db
        .execute("UPDATE observations SET prompt=2 WHERE schema_v=4", [])?;
    assert!(lib.cached(&item, &attempt)?.is_none());
    lib.db
        .execute("UPDATE observations SET prompt=4 WHERE schema_v=4", [])?;
    let current = lib.finish(&item, &attempt, 8, Err("网络不可用".into()))?;
    assert_eq!(current.note, "留存测试");
    assert_eq!(current.colors, item.colors);
    assert_eq!(current.vision.unwrap().version, 4);
    drop(lib);
    let lib = Library::open(dir.path())?;
    let evidence=lib.db.query_row("SELECT count(*),sum(kind='interpretation'),sum(status='na') FROM feature_evidence WHERE work_id=?",
        [item.id],|r|Ok((r.get::<_,i64>(0)?,r.get::<_,i64>(1)?,r.get::<_,i64>(2)?)))?;
    assert_eq!(evidence, (9, 1, 1));
    let saved: String =
        lib.db
            .query_row("SELECT result FROM observations WHERE id=?", [id], |r| {
                r.get(0)
            })?;
    assert_eq!(saved, bytes);
    let history = lib.history()?;
    assert_eq!(history.len(), 4);
    assert_eq!(history[3]["review"]["note"], "照片是网页中的素材");
    assert_eq!(history[3]["fields"], old["result"]["fields"]);
    assert_eq!(history[3]["created"], 123);
    lib.remove(item.id)?;
    assert_eq!(
        lib.db
            .query_row("SELECT count(*) FROM feature_evidence", [], |r| r
                .get::<_, i64>(0))?,
        0
    );
    Ok(())
}

#[test]
fn migrate_m2_and_preserve_evidence_after_errors() -> Result<()> {
    use serde_json::json;
    let root = tempfile::tempdir()?;
    let lib = Library::open(root.path())?;
    let item = lib
        .import(Path::new("../tests/fixtures/m25/poster-1.png"), None)?
        .item;
    let original = fs::read(item.thumb.as_ref().unwrap())?;
    let legacy = json!({"version":1,"model":"qwen3.5:9b","digest":"old",
        "fields":{"composition":"居中","medium":"平面设计","light":"平涂","texture":"纸纹","evidence":"背景有细小颗粒"}});
    lib.db
        .execute_batch("DROP TABLE observations; PRAGMA user_version=0;")?;
    lib.db.execute(
        "UPDATE works SET vision=?1,note='保留纸纹，只在海报偏爱曲线' WHERE id=?2",
        params![legacy.to_string(), item.id],
    )?;
    drop(lib);
    let lib = Library::open(root.path())?;
    let current = lib.get(item.id)?;
    assert_eq!(current.vision.as_ref().unwrap().provider, "ollama");
    assert_eq!(current.note, "保留纸纹，只在海报偏爱曲线");
    assert_eq!(fs::read(current.thumb.as_ref().unwrap())?, original);
    assert_eq!(lib.history()?.len(), 1);
    let mut request = local_attempt();
    request.revision = "old".into();
    assert!(lib.cached(&current, &request)?.is_none());
    request.provider = "deepseek";
    request.model = "deepseek-flash";
    request.revision = "v1".into();
    let cloud = Observation {
        provider: request.provider.into(),
        model: request.model.into(),
        digest: "v1".into(),
        version: crate::vision::VERSION,
        fields: crate::aesthetic::fixture(),
    };
    lib.finish(&current, &request, 12, Ok((cloud.clone(), false)))?;
    let id = lib.history()?[0]["id"].as_i64().unwrap();
    assert!(lib.review(id, "依据不足", "纠正", " ").is_err());
    lib.review(id, "依据不足", "纠正", "轮廓居中")?;
    lib.finish(&current, &request, 1, Ok((cloud, true)))?;
    assert_eq!(lib.history()?.len(), 2);
    assert!(lib.cached(&current, &request)?.is_some());
    request.provider = "ollama";
    assert!(lib.cached(&current, &request)?.is_none());
    request.provider = "deepseek";
    for rev in ["", "v2"] {
        request.revision = rev.to_owned();
        assert!(lib.cached(&current, &request)?.is_none());
    }
    for error in ["断网", "超时", "无效 JSON", "未确认图片输入能力"] {
        let after = lib.finish(&current, &request, 105, Err(error.into()))?;
        assert_eq!(after.vision.unwrap().digest, "v1");
        assert_eq!(after.vision_error.as_deref(), Some(error));
        assert_eq!(after.colors, item.colors);
        assert_eq!(after.note, current.note);
    }
    drop(lib);
    let lib = Library::open(root.path())?;
    let rows = lib.history()?;
    assert_eq!(rows.len(), 6);
    assert_eq!(rows[4]["review"]["note"], "轮廓居中");
    assert_eq!(rows[5]["fields"], legacy["fields"]);
    assert!(rows[5]["created"].is_null());
    lib.remove(item.id)?;
    assert!(lib.history()?.is_empty());
    Ok(())
}

#[test]
fn mixed_folder_recovery_and_no_source_deletion() -> Result<()> {
    let root = tempfile::tempdir()?;
    let input = root.path().join("作品");
    let db = root.path().join("private");
    fs::create_dir_all(input.join("子目录"))?;
    let red = input.join("红.png");
    let moved = input.join("子目录/副本.PNG");
    let bad = input.join("损坏.jpg");
    let missing = input.join("缺失.png");
    let sample = RgbImage::from_pixel(80, 60, Rgb([203, 12, 23]));
    sample.save(&red)?;
    fs::copy(&red, &moved)?;
    fs::write(input.join("说明.txt"), "说明")?;
    fs::write(&bad, b"broken")?;
    let batch = scan(vec![input, missing.clone()]);
    assert_eq!(batch.files.len(), 4);
    assert_eq!(batch.skipped, 1);
    let lib = Library::open(&db)?;
    let item = lib.import(&red, None)?.item;
    assert_eq!(item.colors, vec!["#CB0C17"]);
    assert_eq!(item.width, 80);
    assert!(lib.import(&moved, None)?.duplicate);
    let failed = lib.import(&bad, None)?.item;
    assert!(failed.issue.is_some());
    let absent = lib.import(&missing, None)?.item;
    assert!(absent.issue.is_some());
    assert_eq!(lib.list()?.len(), 3);
    sample.save(&bad)?;
    assert!(lib.import(&bad, Some(failed.id))?.item.issue.is_none());
    RgbImage::from_pixel(90, 60, Rgb([30, 14, 230])).save(&missing)?;
    assert!(lib.import(&missing, Some(absent.id))?.item.thumb.is_some());
    drop(lib);
    let lib = Library::open(&db)?;
    fs::remove_file(&red)?;
    assert!(lib.get(item.id)?.issue.is_some());
    assert!(lib.import(&missing, Some(item.id)).is_err());
    let found = lib.import(&moved, Some(item.id))?.item;
    assert_eq!(found.id, item.id);
    assert!(found.issue.is_none());
    let thumb = found.thumb.unwrap();
    assert!(thumb.exists());
    lib.remove(item.id)?;
    assert!(!thumb.exists());
    assert!(moved.exists());
    assert_eq!(lib.list()?.len(), 2);
    Ok(())
}

#[test]
fn transparency_and_limits() {
    let clear = image::DynamicImage::new_rgba8(10, 10);
    assert_eq!(
        pixels::palette(&pixels::scaled(&clear, 768)),
        vec!["#FFFFFF"]
    );
    assert!(pixels::decode(b"").is_err());
    assert!(thumb_path(Path::new("cache"), "../file").is_err());
}

#[test]
#[ignore = "需要本地启动的 Ollama 与 qwen3.5:9b，仅使用项目原创样图"]
fn local_vision() -> Result<()> {
    let root = tempfile::tempdir()?;
    let lib = Library::open(root.path())?;
    let work = lib.import(Path::new("../public/art/poppy.jpg"), None)?.item;
    let mut request = local_attempt();
    let result = tauri::async_runtime::block_on(crate::vision::local(
        Library::open(root.path())?,
        &work,
        &mut request,
    ))?;
    assert!(!result.1);
    lib.finish(&work, &request, 0, Ok(result))?;
    assert!(tauri::async_runtime::block_on(crate::vision::local(lib, &work, &mut request))?.1);
    Ok(())
}

fn local_attempt() -> crate::history::Attempt<'static> {
    crate::history::Attempt {
        provider: "ollama",
        model: "qwen3.5:9b",
        batch: "test",
        revision: String::new(),
        position: 1,
        elapsed_ms: 0,
        usage: None,
    }
}

#[test]
#[ignore = "仅在启动本机 Ollama 后手动评测 30 张许可样本"]
fn local_benchmark() -> Result<()> {
    use std::time::Instant;
    let root = tempfile::tempdir()?;
    let lib = Library::open(root.path())?;
    let files = scan(vec![PathBuf::from("../tests/fixtures/m25")]).files;
    assert_eq!(files.len(), 30);
    let mut out = fs::File::create("target/m31-local.jsonl")?;
    let start = Instant::now();
    for path in files {
        let item = lib.import(&path, None)?.item;
        let timer = Instant::now();
        let mut attempt = local_attempt();
        let result = tauri::async_runtime::block_on(crate::vision::local(
            Library::open(root.path())?,
            &item,
            &mut attempt,
        ))
        .map(|r| r.0);
        let row = serde_json::json!({"sample":item.name,"hash":item.hash,"ms":timer.elapsed().as_millis(),
            "elapsedMs":start.elapsed().as_millis(),"result":result.as_ref().ok(),"error":result.as_ref().err().map(|e|e.to_string()),
            "usage":attempt.usage,"sampler":item.sampler,"prompt":crate::vision::PROMPT_VERSION,"schema":crate::vision::VERSION});
        writeln!(out, "{row}")?;
        println!("{} {} ms", item.name, timer.elapsed().as_millis());
    }
    Ok(())
}

#[test]
fn clipboard_import_dedups_and_isolates_captures() -> Result<()> {
    let root = tempfile::tempdir()?;
    let lib = Library::open(root.path())?;
    assert!(lib.import_clipboard(b"not-an-image", Some("png")).is_err());
    assert!(!root.path().join("captures").exists());

    let png_bytes = fs::read("../tests/fixtures/m25/poster-1.png")?;
    let first = lib.import_clipboard(&png_bytes, Some("png"))?;
    assert!(!first.duplicate);
    assert!(first.item.path.contains("captures"));
    assert!(!first.item.colors.is_empty());

    let second = lib.import_clipboard(&png_bytes, Some("jpg"))?;
    assert!(second.duplicate);
    assert_eq!(second.item.id, first.item.id);
    assert_eq!(fs::read_dir(root.path().join("captures"))?.count(), 1);
    Ok(())
}
