//! 一轮一次原子更新，旧版本窗口不能覆盖较新的选择。
use crate::library::{Library, Result};
use rusqlite::{params, OptionalExtension};
use serde_json::Value;

impl Library {
    fn rounds(&self) -> Result<Vec<Value>> {
        let mut stmt = self
            .db
            .prepare("SELECT data FROM calibration ORDER BY rowid DESC")?;
        let rows = stmt.query_map([], |r| r.get::<_, String>(0))?;
        rows.map(|s| Ok(serde_json::from_str(&s?)?)).collect()
    }

    fn verify_question(&self, q: &Value) -> Result<()> {
        let axis = q["axis"].as_str().ok_or("缺少目标维度")?;
        let groups: Value = serde_json::from_str(include_str!("../../src/contrasts.json"))?;
        let left = &q["left"];
        let right = &q["right"];
        let group = groups[axis]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(Value::as_array)
            .find(|g| g.contains(&left["tag"]) && g.contains(&right["tag"]))
            .ok_or("无明确对照")?;
        if left["hash"] == right["hash"]
            || left["tag"] == right["tag"]
            || (axis == "shape" && q["medium"] == "web")
            || q["medium"] == "other"
        {
            return Err("无效题目".into());
        }
        for side in [left, right] {
            let raw:String=self.db.query_row(
                "SELECT result FROM observations WHERE id=?1 AND work_id=?2 AND hash=?3 AND schema_v=4 AND result IS NOT NULL",
                params![side["observation"].as_i64(),side["work"].as_i64(),side["hash"].as_str()],|r|r.get(0))?;
            let data: Value = serde_json::from_str(&raw)?;
            let f = &data["fields"];
            crate::aesthetic::validate(f)?;
            let tags = f[axis]["tags"].as_array().ok_or("观察缺少特征")?;
            if f["medium"]["status"] != "seen"
                || f["medium"]["tags"][0] != q["medium"]
                || f[axis]["status"] != "seen"
                || !tags.contains(&side["tag"])
                || tags.iter().filter(|t| group.contains(t)).count() != 1
            {
                return Err("作品与题目不匹配".into());
            }
        }
        Ok(())
    }

    fn persist_round(&self, data: &Value) -> Result<()> {
        let tx = self.db.unchecked_transaction()?;
        let id = data["id"].as_str().ok_or("缺少轮次")?;
        let rev = data["revision"].as_i64().ok_or("缺少版本")?;
        let votes = data["votes"].as_array().ok_or("缺少选择记录")?;
        let decisions = data["decisions"].as_array().ok_or("缺少确认状态")?;
        let project = data["project"].as_str().ok_or("缺少项目范围")?;
        if !data["corpus"].is_null()
            && !matches!(
                data["corpus"].as_str(),
                Some("personal" | "curated" | "engineering")
            )
        {
            return Err("无效的校准来源".into());
        }
        if id.is_empty()
            || project.chars().count() > 60
            || !data["started"].is_number()
            || votes.iter().filter(|v| v["undone"].is_null()).count() > 10
            || (data["ended"].is_null() && (data["current"].is_null() || !decisions.is_empty()))
        {
            return Err("轮次数据无效".into());
        }
        let old: Option<String> = tx
            .query_row("SELECT data FROM calibration WHERE id=?", [id], |r| {
                r.get(0)
            })
            .optional()?;
        if let Some(raw) = old {
            let before: Value = serde_json::from_str(&raw)?;
            if before["revision"].as_i64().and_then(|n| n.checked_add(1)) != Some(rev)
                || before["started"] != data["started"]
                || before["project"] != data["project"]
                || before["corpus"] != data["corpus"]
            {
                return Err("本轮已更新，请重新打开校准".into());
            }
            let prior = before["votes"].as_array().ok_or("原记录损坏")?;
            if votes.len() == prior.len() + 1 {
                let v = &votes[prior.len()];
                if !votes.starts_with(prior)
                    || !before["ended"].is_null()
                    || !decisions.is_empty()
                    || !matches!(
                        v["choice"].as_str(),
                        Some(
                            "left"
                                | "right"
                                | "left_only"
                                | "right_only"
                                | "both"
                                | "neither"
                                | "skip"
                        )
                    )
                    || !v["at"].is_number()
                    || !v["undone"].is_null()
                    || ["axis", "medium", "left", "right", "quality"]
                        .iter()
                        .any(|k| v[*k] != before["current"][*k])
                {
                    return Err("选择与当前题目不符".into());
                }
            } else if prior != votes {
                let i = prior
                    .iter()
                    .rposition(|v| v["undone"].is_null())
                    .ok_or("无可撤销的选择")?;
                let mut expected = prior.clone();
                expected[i]["undone"] = data["votes"][i]["undone"].clone();
                if expected != *votes
                    || !expected[i]["undone"].is_number()
                    || !decisions.is_empty()
                    || before["decisions"]
                        .as_array()
                        .is_some_and(|a| a.iter().any(|d| d["state"] == "confirmed"))
                    || ["axis", "medium", "left", "right", "quality"]
                        .iter()
                        .any(|k| prior[i][*k] != data["current"][*k])
                {
                    return Err("撤销记录不匹配".into());
                }
            } else if data["ended"].is_null() || !data["current"].is_null() {
                return Err("不能直接更换题目".into());
            }
        } else if rev != 1
            || !votes.is_empty()
            || !decisions.is_empty()
            || data["current"].is_null()
        {
            return Err("轮次起点无效".into());
        }
        if !data["current"].is_null() {
            let q = &data["current"];
            if !data["ended"].is_null()
                || votes.iter().filter(|v| v["undone"].is_null()).count() >= 10
            {
                return Err("已结束的轮次不能继续出题".into());
            }
            self.verify_question(q)?;
            let mut used = [0, 0];
            for v in votes.iter().filter(|v| v["undone"].is_null()) {
                let ids = [&v["left"]["hash"], &v["right"]["hash"]];
                let tags = [&v["left"]["tag"], &v["right"]["tag"]];
                let matched = ["left", "right"].map(|s| ids.contains(&&q[s]["hash"]));
                if matched[0] && matched[1] {
                    return Err("不能重复同一组作品".into());
                }
                for i in 0..2 {
                    if matched[i] {
                        used[i] += 1;
                        if used[i] >= 2
                            || (q["axis"] == v["axis"]
                                && q["medium"] == v["medium"]
                                && tags.contains(&&q["left"]["tag"])
                                && tags.contains(&&q["right"]["tag"]))
                        {
                            return Err("作品在同一轮重复使用过多".into());
                        }
                    }
                }
            }
        }
        if decisions.len() > 3
            || decisions.iter().any(|d| {
                !matches!(d["state"].as_str(), Some("confirmed" | "ignored" | "later"))
                    || (!d["note"].is_null()
                        && !d["note"]
                            .as_str()
                            .is_some_and(|s| !s.trim().is_empty() && s.chars().count() <= 240))
                    || !d["at"].is_number()
                    || !d["key"].is_string()
            })
        {
            return Err("无效的校准判断".into());
        }
        tx.execute("INSERT INTO calibration(id,revision,data) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET revision=excluded.revision,data=excluded.data",
            params![id,rev,data.to_string()])?;
        tx.commit()?;
        Ok(())
    }
}

#[tauri::command]
pub fn read_rounds(app: tauri::AppHandle) -> std::result::Result<Vec<Value>, String> {
    Library::from_app(&app)
        .and_then(|lib| lib.rounds())
        .map_err(|e| e.to_string())
}
#[tauri::command]
pub fn store_round(app: tauri::AppHandle, data: Value) -> std::result::Result<(), String> {
    Library::from_app(&app)
        .and_then(|lib| lib.persist_round(&data))
        .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn validate_pair_scope_version_and_undo() -> Result<()> {
        let dir = tempfile::tempdir()?;
        let lib = Library::open(dir.path())?;
        for (i, tag) in [(1, "organic"), (2, "angular")] {
            let mut fields = crate::aesthetic::fixture();
            fields["shape"]["tags"] = json!([tag]);
            lib.db.execute(
                "INSERT INTO works(path,hash,version) VALUES(?1,?1,1)",
                [i.to_string()],
            )?;
            lib.db.execute("INSERT INTO observations(work_id,hash,sampler,provider,model,revision,prompt,schema_v,batch,position,result)
                VALUES(?1,?2,1,'ollama','test','',4,4,'fixture',?1,?3)",
                params![i,i.to_string(),json!({"fields":fields}).to_string()])?;
        }
        let q = json!({"medium":"poster","axis":"shape","quality":0.8,
          "left":{"work":1,"hash":"1","observation":1,"tag":"organic"},
          "right":{"work":2,"hash":"2","observation":2,"tag":"angular"}});
        let mut r = json!({"id":"demo","revision":1,"project":"印刷展","started":1,"votes":[],"decisions":[],"current":q});
        r["current"]["medium"] = json!("web");
        assert!(lib.persist_round(&r).is_err());
        r["current"] = q.clone();
        lib.persist_round(&r)?;
        assert!(lib.persist_round(&r).is_err());
        let mut vote = q.clone();
        vote["choice"] = json!("both");
        vote["at"] = json!(2);
        r["votes"] = json!([vote]);
        r["revision"] = json!(2);
        assert!(lib.persist_round(&r).is_err());
        r["current"] = Value::Null;
        r["ended"] = json!(3);
        lib.persist_round(&r)?;
        drop(lib);
        let lib = Library::open(dir.path())?;
        assert_eq!(lib.rounds()?, vec![r.clone()]);
        r["votes"][0]["undone"] = json!(4);
        r["revision"] = json!(3);
        r["current"] = q.clone();
        r["ended"] = Value::Null;
        r["project"] = json!("其他项目");
        assert!(lib.persist_round(&r).is_err());
        r["project"] = json!("印刷展");
        lib.persist_round(&r)?;

        // 验证 left_only / right_only 选择以及 corpus 防篡改校验。
        let mut curated = json!({"id":"curated-1","revision":1,"project":"","corpus":"curated","started":10,"votes":[],"decisions":[],"current":q});
        lib.persist_round(&curated)?;
        let mut rel_vote = q.clone();
        rel_vote["choice"] = json!("left_only");
        rel_vote["at"] = json!(11);
        curated["votes"] = json!([rel_vote]);
        curated["revision"] = json!(2);
        curated["current"] = Value::Null;
        curated["ended"] = json!(12);
        curated["corpus"] = json!("personal");
        assert!(lib.persist_round(&curated).is_err());
        curated["corpus"] = json!("curated");
        lib.persist_round(&curated)?;
        Ok(())
    }
}
