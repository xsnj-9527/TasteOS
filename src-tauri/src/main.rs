#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod aesthetic;
mod cloud;
mod credentials;
mod history;
mod library;
mod pixels;
mod refine;
mod studio;
mod taste;
mod vision;

use rusqlite::{Connection, OptionalExtension};
use std::{fs, io::Write, path::Path};
use tauri::Manager;

fn open_demo(dir: &Path) -> Result<Connection, String> {
    fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let db = Connection::open(dir.join("sample-v1.sqlite3")).map_err(|e| e.to_string())?;
    db.execute_batch(
        "PRAGMA secure_delete=ON;
         CREATE TABLE IF NOT EXISTS demo (
             id INTEGER PRIMARY KEY CHECK(id=1),
             snapshot TEXT NOT NULL CHECK(json_valid(snapshot))
         );",
    )
    .map_err(|e| e.to_string())?;
    Ok(db)
}

fn database(app: &tauri::AppHandle) -> Result<Connection, String> {
    let dir = app.path().app_local_data_dir().map_err(|e| e.to_string())?;
    open_demo(&dir.join("demo"))
}

#[tauri::command]
fn load_demo(app: tauri::AppHandle) -> Result<Option<String>, String> {
    database(&app)?
        .query_row("SELECT snapshot FROM demo WHERE id=1", [], |row| row.get(0))
        .optional()
        .map_err(|e| e.to_string())
}

fn store(db: &Connection, snapshot: &str) -> rusqlite::Result<usize> {
    db.execute("INSERT OR REPLACE INTO demo VALUES (1, ?1)", [snapshot])
}

#[tauri::command]
async fn save_demo(app: tauri::AppHandle, snapshot: String) -> Result<(), String> {
    store(&database(&app)?, &snapshot)
        .map(|_| ())
        .map_err(|e| e.to_string())
}

// 先在同目录完整写入，最后再替换目标，失败时保留旧文件。
fn write_brief(path: Option<&Path>, markdown: &str) -> Result<bool, String> {
    let Some(path) = path else { return Ok(false) };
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

#[tauri::command]
async fn export_brief(window: tauri::Window, markdown: String) -> Result<bool, String> {
    let target = rfd::AsyncFileDialog::new()
        .set_parent(&window)
        .set_title("保存设计简报")
        .add_filter("Markdown", &["md"])
        .set_file_name("DESIGN.md")
        .save_file()
        .await;
    write_brief(target.as_ref().map(|file| file.path()), &markdown)
}

fn main() {
    tauri::Builder::default()
        .manage(cloud::Grants::default())
        .invoke_handler(tauri::generate_handler![
            load_demo,
            save_demo,
            export_brief,
            library::pick_images,
            library::scan_images,
            library::import_image,
            library::import_clipboard_image,
            library::list_images,
            library::remove_image,
            library::preview_image,
            library::save_note,
            cloud::analysis_plan,
            cloud::key_status,
            cloud::update_key,
            cloud::test_model,
            cloud::begin_batch,
            cloud::analyze_image,
            cloud::revoke_batch,
            history::observation_history,
            history::review_observation,
            taste::taste_entries,
            taste::change_taste,
            refine::read_rounds,
            refine::store_round,
            studio::pick_style_card,
            studio::read_style_cards,
            studio::save_style_card,
            studio::delete_style_card,
            studio::export_style_card,
            studio::read_studio_projects,
            studio::save_studio_project,
            studio::delete_studio_project
        ])
        .run(tauri::generate_context!())
        .expect("无法启动 TasteOS");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reopen_and_clear_sample() {
        let root = tempfile::tempdir().unwrap();
        let dir = root.path().join("demo");
        let personal = root.path().join("personal.sqlite3");
        fs::write(&personal, "独立档案").unwrap();
        let value = r#"{"preference":"海报更喜欢有机曲线"}"#;
        store(&open_demo(&dir).unwrap(), value).unwrap();
        let db = open_demo(&dir).unwrap();
        assert!(store(&db, "损坏").is_err());
        assert_eq!(
            db.query_row("SELECT snapshot FROM demo", [], |r| r.get::<_, String>(0))
                .unwrap(),
            value
        );
        store(&db, "null").unwrap();
        assert_eq!(
            open_demo(&dir)
                .unwrap()
                .query_row("SELECT snapshot FROM demo", [], |r| r.get::<_, String>(0))
                .unwrap(),
            "null"
        );
        assert_eq!(fs::read_to_string(personal).unwrap(), "独立档案");
    }

    #[test]
    fn cancel_fail_and_export() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("DESIGN.md");
        let text = "# 编辑后的简报\n";
        assert!(!write_brief(None, text).unwrap());
        assert!(!path.exists());
        fs::write(&path, "旧版").unwrap();
        assert!(write_brief(Some(&path.join("missing.md")), text).is_err());
        assert_eq!(fs::read_to_string(&path).unwrap(), "旧版");
        assert!(write_brief(Some(&path), text).unwrap());
        assert_eq!(fs::read_to_string(path).unwrap(), text);
    }
}
