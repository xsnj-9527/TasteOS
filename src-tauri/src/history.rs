//! 观察与评测记录追加保存。works.vision 只作为列表的最近一次有效观察。
use crate::{
    library::{Library, Result, Work},
    vision::{Observation, PROMPT_VERSION, VERSION},
};
use rusqlite::{params, Connection, OptionalExtension};
use serde_json::{json, Value};

pub fn init(db: &Connection) -> Result<()> {
    db.execute_batch("PRAGMA foreign_keys=ON;")?;
    let version = db.pragma_query_value(None, "user_version", |row| row.get::<_, i64>(0))?;
    if version >= 34 {
        return Ok(());
    }
    let tx = db.unchecked_transaction()?;
    if version < 25 {
        tx.execute_batch("
      CREATE TABLE IF NOT EXISTS observations(
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        work_id INTEGER NOT NULL REFERENCES works(id) ON DELETE CASCADE,
        hash TEXT NOT NULL, sampler INTEGER NOT NULL, provider TEXT NOT NULL, model TEXT NOT NULL,
        revision TEXT NOT NULL, prompt INTEGER NOT NULL, schema_v INTEGER NOT NULL,
        created INTEGER, batch TEXT NOT NULL, position INTEGER NOT NULL, ms INTEGER, elapsed_ms INTEGER,
        result TEXT, failure TEXT, usage TEXT, review TEXT,
        CHECK((result IS NULL) <> (failure IS NULL))
      );
      CREATE INDEX IF NOT EXISTS observation_match ON observations(work_id,provider,model,revision,prompt,schema_v);
      CREATE UNIQUE INDEX IF NOT EXISTS legacy_work ON observations(work_id) WHERE batch='m2';
      INSERT OR IGNORE INTO observations(work_id,hash,sampler,provider,model,revision,prompt,schema_v,batch,position,result)
        SELECT id,hash,version,'ollama',json_extract(vision,'$.model'),COALESCE(json_extract(vision,'$.digest'),''),1,1,'m2',0,vision
        FROM works WHERE hash IS NOT NULL AND vision IS NOT NULL AND json_valid(vision) AND json_extract(vision,'$.version')=1;
        ")?;
    }
    // 原始观察只存一次。视图只展开新版，保留状态和证据，不把候选或解读当成偏好。
    if version < 33 {
        tx.execute_batch("
        CREATE VIEW IF NOT EXISTS feature_evidence AS
        SELECT o.work_id, o.id AS observation_id, o.hash, o.sampler, o.schema_v, d.key AS dimension,
               CASE WHEN d.key='mood' THEN 'interpretation' ELSE 'observation' END AS kind,
               d.value->>'status' AS status, d.value->>'area' AS area, d.value->>'evidence' AS evidence,
               d.value->'tags' AS tags, d.value->'materials' AS materials, d.value->'inner' AS inner_tags
        FROM observations o, json_each(o.result,'$.fields') d
        WHERE o.schema_v IN (3,4) AND o.result IS NOT NULL AND d.type='object';
        CREATE TABLE IF NOT EXISTS taste_events(
          id INTEGER PRIMARY KEY AUTOINCREMENT, topic TEXT NOT NULL, data TEXT NOT NULL CHECK(json_valid(data)),
          saved INTEGER NOT NULL DEFAULT(unixepoch()), undone INTEGER
        );
        CREATE INDEX IF NOT EXISTS taste_active ON taste_events(topic,id) WHERE undone IS NULL;
        CREATE TABLE IF NOT EXISTS calibration(
          id TEXT PRIMARY KEY, revision INTEGER NOT NULL, data TEXT NOT NULL CHECK(json_valid(data))
        );")?;
    }
    tx.execute_batch(
        "CREATE TABLE IF NOT EXISTS style_cards(
          id TEXT PRIMARY KEY,
          updated INTEGER NOT NULL DEFAULT(unixepoch()),
          data TEXT NOT NULL CHECK(json_valid(data))
        );
        CREATE TABLE IF NOT EXISTS studio_projects(
          id TEXT PRIMARY KEY,
          updated INTEGER NOT NULL DEFAULT(unixepoch()),
          data TEXT NOT NULL CHECK(json_valid(data))
        );
        PRAGMA user_version=34;",
    )?;
    tx.commit()?;
    Ok(())
}

pub struct Attempt<'a> {
    pub provider: &'a str,
    pub model: &'a str,
    pub revision: String,
    pub batch: &'a str,
    pub position: usize,
    pub elapsed_ms: u64,
    pub usage: Option<Value>,
}

impl Library {
    pub fn cached(&self, item: &Work, request: &Attempt) -> Result<Option<Observation>> {
        if request.revision.is_empty() {
            return Ok(None);
        }
        let row: Option<String> = self
            .db
            .query_row(
                "SELECT result FROM observations WHERE
            work_id=?1 AND hash=?2 AND sampler=?3 AND provider=?4 AND model=?5 AND revision=?6
            AND prompt=?7 AND schema_v=?8 AND result IS NOT NULL ORDER BY id DESC LIMIT 1",
                params![
                    item.id,
                    item.hash,
                    item.sampler,
                    request.provider,
                    request.model,
                    request.revision,
                    PROMPT_VERSION,
                    VERSION
                ],
                |r| r.get(0),
            )
            .optional()?;
        Ok(row
            .and_then(|s| serde_json::from_str::<Observation>(&s).ok())
            .filter(|o| {
                o.version == VERSION
                    && o.model == request.model
                    && o.provider == request.provider
                    && o.digest == request.revision
                    && crate::aesthetic::validate(&o.fields).is_ok()
            }))
    }

    pub fn finish(
        &self,
        item: &Work,
        request: &Attempt,
        ms: u64,
        result: Result<(Observation, bool)>,
    ) -> Result<Work> {
        let tx = self.db.unchecked_transaction()?;
        let checked = result.and_then(|(observation, hit)| {
            if observation.version != VERSION
                || observation.provider != request.provider
                || observation.model != request.model
                || observation.digest != request.revision
            {
                return Err("观察版本或模型来源不匹配".into());
            }
            crate::aesthetic::validate(&observation.fields)?;
            Ok((observation, hit))
        });
        let (snapshot, cached, error) = match checked {
            Ok((observation, hit)) => (Some(serde_json::to_string(&observation)?), hit, None),
            Err(e) => (None, false, Some(e.to_string())),
        };
        if tx.execute("UPDATE works SET vision=COALESCE(?1,vision),vision_error=?2 WHERE id=?3 AND hash=?4 AND version=?5",
            params![snapshot,error,item.id,item.hash,item.sampler])?!=1{return Err("作品已移除或发生变化".into())}
        if !cached {
            tx.execute("INSERT INTO observations(work_id,hash,sampler,provider,model,revision,prompt,schema_v,created,batch,position,ms,result,failure,usage,elapsed_ms)
                VALUES(?1,?2,?3,?4,?5,?6,?7,?8,unixepoch(),?9,?10,?11,?12,?13,?14,?15)",
                params![item.id,item.hash,item.sampler,request.provider,request.model,request.revision,PROMPT_VERSION,VERSION,
                    request.batch,request.position,ms,snapshot,error,request.usage.as_ref().map(Value::to_string),request.elapsed_ms])?;
        }
        tx.commit()?;
        self.get(item.id)
    }

    pub fn history(&self) -> Result<Vec<Value>> {
        let mut stmt=self.db.prepare("SELECT json_object('id',id,'workId',work_id,'hash',hash,'sampler',sampler,
            'provider',provider,'model',model,'revision',revision,'prompt',prompt,'schema',schema_v,'created',created,
            'batch',batch,'position',position,'ms',ms,'elapsedMs',elapsed_ms,'fields',json_extract(result,'$.fields'),'error',failure,
            'usage',json(usage),'review',json(review)) FROM observations ORDER BY id DESC")?;
        let rows = stmt.query_map([], |r| r.get::<_, String>(0))?;
        rows.map(|row| Ok(serde_json::from_str(&row?)?)).collect()
    }

    pub fn review(&self, id: i64, support: &str, verdict: &str, note: &str) -> Result<()> {
        if !["有依据", "依据不足", "不确定"].contains(&support)
            || !["确认", "纠正", "暂不判断"].contains(&verdict)
            || note.chars().count() > 500
            || (verdict == "纠正" && note.trim().is_empty())
        {
            return Err("请补全评测及纠正内容".into());
        }
        let feedback = json!({"support":support,"verdict":verdict,"note":note.trim()});
        if self.db.execute(
            "UPDATE observations SET review=? WHERE id=? AND result IS NOT NULL",
            params![feedback.to_string(), id],
        )? != 1
        {
            return Err("观察不存在".into());
        }
        Ok(())
    }
}

#[tauri::command]
pub fn observation_history(app: tauri::AppHandle) -> std::result::Result<Vec<Value>, String> {
    Library::from_app(&app)
        .and_then(|lib| lib.history())
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn review_observation(
    app: tauri::AppHandle,
    id: i64,
    support: String,
    verdict: String,
    note: String,
) -> std::result::Result<(), String> {
    Library::from_app(&app)
        .and_then(|lib| lib.review(id, &support, &verdict, &note))
        .map_err(|e| e.to_string())
}
