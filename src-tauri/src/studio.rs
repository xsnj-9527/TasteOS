//! 风格卡库与个人创作室持久化。外部旧卡只读导入，导出时原子写入且不含个人原图路径。
use crate::library::{Library, Result};
use rusqlite::params;
use serde::Serialize;
use serde_json::Value;
use std::{
    fs,
    io::Write,
    path::{Path, PathBuf},
};

const MAX_CARD_BYTES: usize = 1_048_576;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PickedCard {
    pub file_name: String,
    pub content: String,
}

fn valid_id(id: &str) -> Result<()> {
    if id.is_empty()
        || id.len() > 80
        || !id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
    {
        return Err("标识无效（仅支持字母、数字、下划线或连字符，长度 1–80）".into());
    }
    Ok(())
}

fn sanitize_md_name(raw: &str) -> String {
    let base = Path::new(raw)
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("style-card.md")
        .chars()
        .map(|c| {
            if matches!(c, '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*') {
                '-'
            } else {
                c
            }
        })
        .collect::<String>();
    let trimmed = base.trim();
    if trimmed.is_empty() {
        return "style-card.md".into();
    }
    if trimmed.to_ascii_lowercase().ends_with(".md") {
        trimmed.into()
    } else {
        format!("{trimmed}.md")
    }
}

fn read_card_readonly(path: &Path) -> Result<PickedCard> {
    let meta = fs::metadata(path).map_err(|_| "无法访问选中的风格卡文件")?;
    if !meta.is_file() {
        return Err("请选择有效的风格卡文件".into());
    }
    if meta.len() > MAX_CARD_BYTES as u64 {
        return Err("风格卡文件过大（上限 1 MB）".into());
    }
    let bytes = fs::read(path).map_err(|_| "读取风格卡文件失败")?;
    let content = String::from_utf8(bytes).map_err(|_| "风格卡必须使用 UTF-8 编码")?;
    let file_name = path
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("card.md")
        .to_owned();
    Ok(PickedCard { file_name, content })
}

fn write_markdown(path: Option<&Path>, markdown: &str) -> std::result::Result<bool, String> {
    let Some(path) = path else {
        return Ok(false);
    };
    if !path
        .extension()
        .is_some_and(|s| s.eq_ignore_ascii_case("md"))
    {
        return Err("请选择 .md 文件".into());
    }
    let dir = path.parent().ok_or("目标目录无效")?;
    let mut file = tempfile::NamedTempFile::new_in(dir).map_err(|e| e.to_string())?;
    file.write_all(markdown.as_bytes())
        .map_err(|e| e.to_string())?;
    file.as_file().sync_all().map_err(|e| e.to_string())?;
    file.persist(path).map_err(|e| e.error.to_string())?;
    Ok(true)
}

impl Library {
    fn style_cards(&self) -> Result<Vec<Value>> {
        let mut stmt = self
            .db
            .prepare("SELECT data FROM style_cards ORDER BY updated DESC, rowid DESC")?;
        let rows = stmt.query_map([], |r| r.get::<_, String>(0))?;
        rows.map(|s| Ok(serde_json::from_str(&s?)?)).collect()
    }

    fn upsert_style_card(&self, id: &str, data: &Value) -> Result<Vec<Value>> {
        valid_id(id)?;
        if data["meta"]["id"].as_str() != Some(id) || !data["meta"]["title"].is_string() {
            return Err("风格卡标识与内容不匹配".into());
        }
        self.db.execute(
            "INSERT INTO style_cards(id,updated,data) VALUES(?1,unixepoch(),?2)
             ON CONFLICT(id) DO UPDATE SET updated=unixepoch(),data=excluded.data",
            params![id, data.to_string()],
        )?;
        self.style_cards()
    }

    fn remove_style_card(&self, id: &str) -> Result<Vec<Value>> {
        valid_id(id)?;
        // 同一事务内解除所有项目的引用，防止同名卡重新导入后自动生效。
        let tx = self.db.unchecked_transaction()?;
        tx.execute("DELETE FROM style_cards WHERE id=?", [id])?;
        for mut project in self.studio_projects()? {
            if let Some(ids) = project["cardIds"].as_array_mut() {
                let before = ids.len();
                ids.retain(|v| v.as_str() != Some(id));
                if ids.len() != before {
                    tx.execute(
                        "UPDATE studio_projects SET data=?1 WHERE id=?2",
                        params![project.to_string(), project["id"].as_str()],
                    )?;
                }
            }
        }
        tx.commit()?;
        self.style_cards()
    }

    fn studio_projects(&self) -> Result<Vec<Value>> {
        let mut stmt = self
            .db
            .prepare("SELECT data FROM studio_projects ORDER BY updated DESC, rowid DESC")?;
        let rows = stmt.query_map([], |r| r.get::<_, String>(0))?;
        rows.map(|s| Ok(serde_json::from_str(&s?)?)).collect()
    }

    fn upsert_studio_project(&self, id: &str, data: &Value) -> Result<Vec<Value>> {
        valid_id(id)?;
        if data["id"].as_str() != Some(id) || !data["title"].is_string() {
            return Err("创作项目标识与内容不匹配".into());
        }
        self.db.execute(
            "INSERT INTO studio_projects(id,updated,data)
             VALUES(?1,max(unixepoch(),coalesce((SELECT max(updated)+1 FROM studio_projects),0)),?2)
             ON CONFLICT(id) DO UPDATE SET updated=excluded.updated,data=excluded.data",
            params![id, data.to_string()],
        )?;
        self.studio_projects()
    }

    fn remove_studio_project(&self, id: &str) -> Result<Vec<Value>> {
        valid_id(id)?;
        self.db
            .execute("DELETE FROM studio_projects WHERE id=?", [id])?;
        self.studio_projects()
    }
}

#[tauri::command]
pub async fn pick_style_card(
    window: tauri::Window,
) -> std::result::Result<Option<PickedCard>, String> {
    let target: Option<PathBuf> = rfd::AsyncFileDialog::new()
        .set_parent(&window)
        .set_title("导入风格卡")
        .add_filter("Markdown 风格卡", &["md"])
        .pick_file()
        .await
        .map(|f| f.path().to_path_buf());
    let Some(path) = target else {
        return Ok(None);
    };
    read_card_readonly(&path)
        .map(Some)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn read_style_cards(app: tauri::AppHandle) -> std::result::Result<Vec<Value>, String> {
    Library::from_app(&app)
        .and_then(|lib| lib.style_cards())
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn save_style_card(
    app: tauri::AppHandle,
    id: String,
    data: Value,
) -> std::result::Result<Vec<Value>, String> {
    Library::from_app(&app)
        .and_then(|lib| lib.upsert_style_card(&id, &data))
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn delete_style_card(
    app: tauri::AppHandle,
    id: String,
) -> std::result::Result<Vec<Value>, String> {
    Library::from_app(&app)
        .and_then(|lib| lib.remove_style_card(&id))
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn export_style_card(
    window: tauri::Window,
    file_name: String,
    markdown: String,
) -> std::result::Result<bool, String> {
    let safe_name = sanitize_md_name(&file_name);
    let target = rfd::AsyncFileDialog::new()
        .set_parent(&window)
        .set_title("导出兼容风格卡")
        .add_filter("Markdown", &["md"])
        .set_file_name(&safe_name)
        .save_file()
        .await;
    write_markdown(target.as_ref().map(|file| file.path()), &markdown)
}

#[tauri::command]
pub fn read_studio_projects(app: tauri::AppHandle) -> std::result::Result<Vec<Value>, String> {
    Library::from_app(&app)
        .and_then(|lib| lib.studio_projects())
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn save_studio_project(
    app: tauri::AppHandle,
    id: String,
    data: Value,
) -> std::result::Result<Vec<Value>, String> {
    Library::from_app(&app)
        .and_then(|lib| lib.upsert_studio_project(&id, &data))
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn delete_studio_project(
    app: tauri::AppHandle,
    id: String,
) -> std::result::Result<Vec<Value>, String> {
    Library::from_app(&app)
        .and_then(|lib| lib.remove_studio_project(&id))
        .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use rusqlite::Connection;
    use serde_json::json;
    use sha2::{Digest, Sha256};

    #[test]
    fn migrate_v33_to_v34_preserves_history_and_persists_studio() -> Result<()> {
        let dir = tempfile::tempdir()?;
        let db_path = dir.path().join("library.sqlite3");
        {
            let conn = Connection::open(&db_path)?;
            conn.execute_batch(
                "CREATE TABLE works(
                    id INTEGER PRIMARY KEY AUTOINCREMENT, path TEXT NOT NULL, added INTEGER NOT NULL DEFAULT (unixepoch()),
                    hash TEXT UNIQUE, width INTEGER DEFAULT 0, height INTEGER DEFAULT 0,
                    colors TEXT DEFAULT '[]', version INTEGER DEFAULT 0,
                    issue TEXT, note TEXT NOT NULL DEFAULT '', vision TEXT, vision_error TEXT
                );
                CREATE TABLE observations(
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    work_id INTEGER NOT NULL REFERENCES works(id) ON DELETE CASCADE,
                    hash TEXT NOT NULL, sampler INTEGER NOT NULL, provider TEXT NOT NULL, model TEXT NOT NULL,
                    revision TEXT NOT NULL, prompt INTEGER NOT NULL, schema_v INTEGER NOT NULL,
                    created INTEGER, batch TEXT NOT NULL, position INTEGER NOT NULL, ms INTEGER, elapsed_ms INTEGER,
                    result TEXT, failure TEXT, usage TEXT, review TEXT
                );
                CREATE TABLE taste_events(
                    id INTEGER PRIMARY KEY AUTOINCREMENT, topic TEXT NOT NULL, data TEXT NOT NULL CHECK(json_valid(data)),
                    saved INTEGER NOT NULL DEFAULT(unixepoch()), undone INTEGER
                );
                CREATE TABLE calibration(
                    id TEXT PRIMARY KEY, revision INTEGER NOT NULL, data TEXT NOT NULL CHECK(json_valid(data))
                );
                INSERT INTO works(path,hash,version) VALUES('/old/a.jpg','hash-a',1);
                INSERT INTO taste_events(topic,data) VALUES('poster/shape/organic','{\"state\":\"confirmed\"}');
                INSERT INTO calibration(id,revision,data) VALUES('r-1',1,'{\"id\":\"r-1\"}');
                PRAGMA user_version=33;",
            )?;
        }
        let lib = Library::open(dir.path())?;
        let ver: i64 = lib
            .db
            .pragma_query_value(None, "user_version", |r| r.get(0))?;
        assert_eq!(ver, 34);
        assert_eq!(
            lib.db
                .query_row("SELECT COUNT(*) FROM works", [], |r| r.get::<_, i64>(0))?,
            1
        );
        assert_eq!(
            lib.db
                .query_row("SELECT COUNT(*) FROM taste_events", [], |r| r
                    .get::<_, i64>(0))?,
            1
        );
        assert_eq!(
            lib.db
                .query_row("SELECT COUNT(*) FROM calibration", [], |r| r
                    .get::<_, i64>(0))?,
            1
        );

        let card = json!({
            "meta": { "id": "cosmos-poster-taste", "title": "Cosmos 丝网海报" },
            "body": "# Cosmos",
            "fieldOrder": ["id", "title"],
            "unknownFields": {}
        });
        assert!(lib.upsert_style_card("../bad", &card).is_err());
        let cards = lib.upsert_style_card("cosmos-poster-taste", &card)?;
        assert_eq!(cards.len(), 1);

        let proj = json!({
            "id": "proj-1",
            "title": "个人电影观后感网站",
            "medium": "web",
            "intensity": "restrained",
            "cardIds": ["cosmos-poster-taste"]
        });
        let projects = lib.upsert_studio_project("proj-1", &proj)?;
        assert_eq!(projects.len(), 1);
        drop(lib);

        let reopened = Library::open(dir.path())?;
        assert_eq!(reopened.style_cards()?.len(), 1);
        assert_eq!(reopened.studio_projects()?.len(), 1);
        assert_eq!(reopened.remove_style_card("cosmos-poster-taste")?.len(), 0);
        reopened.upsert_style_card("cosmos-poster-taste", &card)?;
        assert_eq!(reopened.studio_projects()?[0]["cardIds"], json!([]));
        assert_eq!(reopened.remove_studio_project("proj-1")?.len(), 0);
        Ok(())
    }

    #[test]
    fn readonly_pick_and_atomic_export() -> Result<()> {
        let dir = tempfile::tempdir()?;
        let original = dir.path().join("legacy-card.md");
        let raw = "---\nid: legacy-1\ntitle: Legacy\n---\n\n内容\n";
        fs::write(&original, raw)?;
        let before_hash = Sha256::digest(fs::read(&original)?);

        let picked = read_card_readonly(&original)?;
        assert_eq!(picked.file_name, "legacy-card.md");
        assert_eq!(picked.content, raw);
        let after_hash = Sha256::digest(fs::read(&original)?);
        assert_eq!(before_hash, after_hash);

        let exported = dir.path().join("exported.md");
        assert!(!write_markdown(None, raw).unwrap());
        assert!(!exported.exists());
        fs::write(&exported, "旧内容")?;
        assert!(write_markdown(Some(&dir.path().join("bad.txt")), raw).is_err());
        assert_eq!(fs::read_to_string(&exported)?, "旧内容");
        assert!(write_markdown(Some(&exported), raw).unwrap());
        assert_eq!(fs::read_to_string(&exported)?, raw);
        Ok(())
    }
}
