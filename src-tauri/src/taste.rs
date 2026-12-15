//! 个人判断与模型观察分开保存。相同载体、维度和标签构成一条独立的修改历史。
use crate::library::{Library, Result};
use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Deserialize, Serialize, PartialEq)]
#[serde(deny_unknown_fields)]
struct Basis {
    total: usize,
    valid: usize,
    applicable: usize,
    support: Vec<i64>,
    conflicts: Vec<i64>,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Judgment {
    state: String,
    #[serde(default)]
    direction: Option<String>,
    text: String,
    project: String,
    basis: Basis,
}

impl Library {
    // 每件作品仅取当前可用的一份观察。旧版本只为回看或撤销保留，不计入候选。
    fn portfolio(&self) -> Result<(Vec<Value>, Vec<Value>)> {
        let tx = self.db.unchecked_transaction()?;
        let result = (self.sources()?, self.tastes()?);
        tx.commit()?;
        Ok(result)
    }

    fn sources(&self) -> Result<Vec<Value>> {
        let mut stmt=self.db.prepare(
          "WITH current_ids AS (
              SELECT max(o.id) AS id FROM observations o JOIN works w
              ON w.id=o.work_id AND w.hash=o.hash AND w.version=o.sampler
              WHERE o.schema_v=4 AND o.result IS NOT NULL GROUP BY o.work_id
           ), needed AS (
              SELECT id FROM current_ids UNION
              SELECT s.value FROM taste_events t, json_each(t.data,'$.basis.support') s WHERE t.undone IS NULL UNION
              SELECT c.value FROM taste_events t, json_each(t.data,'$.basis.conflicts') c WHERE t.undone IS NULL UNION
              SELECT j.atom FROM calibration r,json_tree(r.data) j WHERE j.key='observation'
           )
           SELECT json_object('id',o.id,'workId',o.work_id,'hash',o.hash,'model',o.model,
             'sampler',o.sampler,'schema',o.schema_v,'review',json(o.review),
             'fields',json_extract(o.result,'$.fields'),'archived',c.id IS NULL)
           FROM needed n JOIN observations o ON n.id=o.id LEFT JOIN current_ids c ON c.id=o.id
           ORDER BY o.id DESC")?;
        let mut sources = Vec::new();
        for row in stmt.query_map([], |r| r.get::<_, String>(0))? {
            let source: Value = serde_json::from_str(&row?)?;
            if crate::aesthetic::validate(&source["fields"]).is_ok() {
                sources.push(source);
            }
        }
        Ok(sources)
    }

    fn tastes(&self) -> Result<Vec<Value>> {
        let mut stmt = self.db.prepare(
            "SELECT json_object('topic',topic,'id',id,'saved',saved,'value',json(data))
             FROM taste_events WHERE id IN
             (SELECT max(id) FROM taste_events WHERE undone IS NULL GROUP BY topic)
             ORDER BY id DESC",
        )?;
        let rows = stmt.query_map([], |r| r.get::<_, String>(0))?;
        rows.map(|r| Ok(serde_json::from_str(&r?)?)).collect()
    }

    // 只在首次判断时绑定证据。修改措辞、范围或状态不会悄悄替换原始依据。
    fn verify_basis(&self, topic: &str, basis: &Basis) -> Result<()> {
        let parts: Vec<_> = topic.split('/').collect();
        let [medium, axis, tag] = parts.as_slice() else {
            return Err("无效的特征".into());
        };
        let vocab: Value = serde_json::from_str(include_str!("../../src/taxonomy.json"))?;
        if !vocab["medium"]["tags"][*medium].is_string()
            || !vocab[*axis]["tags"][*tag].is_string()
            || matches!(*axis, "medium" | "mood")
            || (*medium == "web" && *axis == "shape")
            || basis.support.len() * 100 > basis.applicable.saturating_mul(85)
            || basis.support.len() * 2 < basis.applicable
            || basis.support.len() + 2 > basis.applicable
            || basis.conflicts.len() >= basis.support.len()
            || *medium == "other"
            || basis.applicable < 5
            || basis.support.len() < 3
            || basis.support.len() + basis.conflicts.len() > basis.applicable
            || basis.applicable > basis.valid
            || basis.valid > basis.total
        {
            return Err("特征或证据数量无效".into());
        }
        let contrasts: Value = serde_json::from_str(include_str!("../../src/contrasts.json"))?;
        let opposite = contrasts[*axis]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(Value::as_array)
            .find(|set| set.iter().any(|v| v == *tag));
        let mut expected = Basis {
            total: self
                .db
                .query_row("SELECT COUNT(*) FROM works", [], |r| r.get(0))?,
            valid: 0,
            applicable: 0,
            support: vec![],
            conflicts: vec![],
        };
        for row in self.sources()? {
            if row["archived"] != 0 {
                continue;
            }
            expected.valid += 1;
            let f = &row["fields"];
            let review = &row["review"];
            if (!review.is_null() && (review["support"] != "有依据" || review["verdict"] == "纠正"))
                || f["medium"]["status"] != "seen"
                || f["medium"]["tags"][0] != *medium
                || f[*axis]["status"] != "seen"
            {
                continue;
            }
            expected.applicable += 1;
            let tags = f[*axis]["tags"].as_array().ok_or("标签缺失")?;
            let id = row["id"].as_i64().ok_or("观察缺失")?;
            if tags.iter().any(|v| v == *tag) {
                expected.support.push(id)
            } else if opposite.is_some_and(|set| tags.iter().any(|v| set.contains(v))) {
                expected.conflicts.push(id)
            }
        }
        let same = |left: &[i64], right: &[i64]| {
            let mut ids = left.to_vec();
            ids.sort_unstable();
            let mut expected = right.to_vec();
            expected.sort_unstable();
            ids == expected
        };
        if expected.total != basis.total
            || expected.valid != basis.valid
            || expected.applicable != basis.applicable
            || !same(&basis.support, &expected.support)
            || !same(&basis.conflicts, &expected.conflicts)
        {
            return Err("统计或证据引用已变化，请重新打开我的品味".into());
        }
        Ok(())
    }

    fn change(
        &self,
        topic: &str,
        previous: Option<i64>,
        value: Option<Judgment>,
    ) -> Result<Vec<Value>> {
        let tx = self.db.unchecked_transaction()?;
        let current=tx.query_row("SELECT id,data FROM taste_events WHERE topic=? AND undone IS NULL ORDER BY id DESC LIMIT 1",
            [topic],|r|Ok((r.get::<_,i64>(0)?,r.get::<_,String>(1)?))).optional()?;
        if current.as_ref().map(|r| r.0) != previous {
            return Err("档案已更新，请重新打开我的品味".into());
        }
        if let Some(mut v) = value {
            v.text = v.text.trim().to_owned();
            v.project = v.project.trim().to_owned();
            if !matches!(v.state.as_str(), "confirmed" | "rejected" | "later")
                || v.text.is_empty()
                || v.text.chars().count() > 240
                || v.project.chars().count() > 60
            {
                return Err("请核对判断、措辞与项目范围".into());
            }
            let parts: Vec<_> = topic.split('/').collect();
            let [medium, axis, tag] = parts.as_slice() else {
                return Err("未知特征".into());
            };
            let vocab: Value = serde_json::from_str(include_str!("../../src/taxonomy.json"))?;
            let verb = match v.direction.as_deref() {
                Some("prefer") => "我喜欢",
                Some("avoid") => "我回避",
                _ => "",
            };
            let canonical = format!(
                "{}{}中的{}",
                verb,
                vocab["medium"]["tags"][*medium].as_str().unwrap_or(""),
                vocab[*axis]["tags"][*tag].as_str().unwrap_or("")
            );
            if v.state != "confirmed" || *axis == "mood" || verb.is_empty() || v.text != canonical {
                v.direction = Some("note".into());
            }
            if let Some((_, data)) = current {
                let old: Judgment = serde_json::from_str(&data)?;
                if v.basis != old.basis {
                    return Err("原始证据已变化".into());
                }
            } else {
                self.verify_basis(topic, &v.basis)?;
            }
            tx.execute(
                "INSERT INTO taste_events(topic,data) VALUES(?,?)",
                params![topic, serde_json::to_string(&v)?],
            )?;
        } else {
            let id = previous.ok_or("没有可以撤销的操作")?;
            tx.execute(
                "UPDATE taste_events SET undone=unixepoch() WHERE id=?",
                [id],
            )?;
        }
        let entries = self.tastes()?;
        tx.commit()?;
        Ok(entries)
    }
}

#[tauri::command]
pub fn taste_entries(
    app: tauri::AppHandle,
) -> std::result::Result<(Vec<Value>, Vec<Value>), String> {
    Library::from_app(&app)
        .and_then(|lib| lib.portfolio())
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn change_taste(
    app: tauri::AppHandle,
    topic: String,
    previous: Option<i64>,
    value: Option<Judgment>,
) -> std::result::Result<Vec<Value>, String> {
    Library::from_app(&app)
        .and_then(|lib| lib.change(&topic, previous, value))
        .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn scoped_decisions_survive_reopen_and_removal() -> Result<()> {
        let dir = tempfile::tempdir()?;
        let lib = Library::open(dir.path())?;
        lib.db
            .execute_batch("DROP TABLE taste_events; PRAGMA user_version=31;")?;
        drop(lib);
        let lib = Library::open(dir.path())?;
        let paper = "poster/texture/paper";
        let color = "poster/color/warm";
        for i in 1..=5 {
            let mut fields = crate::aesthetic::fixture();
            fields["texture"]["status"] = json!("seen");
            fields["texture"]["tags"] = if i <= 3 {
                json!(["paper"])
            } else {
                json!(["grain"])
            };
            if i > 3 {
                fields["color"]["tags"] = json!(["cool"])
            }
            lib.db.execute(
                "INSERT INTO works(path,hash,version) VALUES(?1,?1,1)",
                [i.to_string()],
            )?;
            lib.db.execute("INSERT INTO observations(work_id,hash,sampler,provider,model,revision,prompt,schema_v,batch,position,result)
            VALUES(?1,?2,1,'deepseek','deepseek-flash','',4,4,'fixture',?1,?3)",
              params![i,i.to_string(),json!({"fields":fields}).to_string()])?;
        }
        let decision = |state: &str| Judgment {
            state: state.into(),
            direction: Some("prefer".into()),
            text: "只喜欢有纤维感的纸纹".into(),
            project: "印刷展".into(),
            basis: Basis {
                total: 5,
                valid: 5,
                applicable: 5,
                support: vec![1, 2, 3],
                conflicts: vec![],
            },
        };
        let mut bad = decision("confirmed");
        bad.basis.support = vec![1, 2, 1];
        assert!(lib.change(paper, None, Some(bad)).is_err());
        assert!(lib
            .change("web/texture/paper", None, Some(decision("confirmed")))
            .is_err());
        for invalid in ["total", "valid", "neutral", "missing"] {
            let mut bad = decision("confirmed");
            match invalid {
                "total" => bad.basis.total += 1,
                "valid" => bad.basis.valid -= 1,
                "neutral" => bad.basis.conflicts.push(4),
                _ => (),
            }
            assert!(lib
                .change(
                    if invalid == "missing" { color } else { paper },
                    None,
                    Some(bad)
                )
                .is_err());
        }
        let first = lib.change(paper, None, Some(decision("confirmed")))?;
        assert_eq!(first[0]["value"]["direction"], "note");
        let id = first[0]["id"].as_i64();
        assert!(lib.change(paper, None, Some(decision("later"))).is_err());
        let mut reject = decision("rejected");
        reject.text = "暖调".into();
        reject.basis.conflicts = vec![4, 5];
        let both = lib.change(color, None, Some(reject))?;
        let later = lib.change(paper, id, Some(decision("later")))?;
        assert_eq!(later[0]["value"]["state"], "later");
        assert_eq!(lib.change(paper, later[0]["id"].as_i64(), None)?, both);
        lib.db.execute("INSERT INTO observations(work_id,hash,sampler,provider,model,revision,prompt,schema_v,batch,position,result)
          SELECT work_id,hash,sampler,'ollama','替代模型','new',4,4,'next',position,result FROM observations WHERE id IN(1,2,5)",[])?;
        let (sources, saved) = lib.portfolio()?;
        assert_eq!(saved, both);
        assert_eq!(sources.iter().filter(|r| r["archived"] == 0).count(), 5);
        assert_eq!(sources.iter().filter(|r| r["archived"] == 1).count(), 3);
        lib.db.execute("DELETE FROM works", [])?;
        drop(lib);
        let lib = Library::open(dir.path())?;
        assert_eq!(lib.tastes()?, both);
        assert_eq!(both[1]["value"]["project"], "印刷展");
        assert_eq!(both[0]["value"]["state"], "rejected");
        assert_eq!(both[1]["value"]["state"], "confirmed");
        assert_eq!(lib.change(paper, id, None)?.len(), 1);
        Ok(())
    }
}
