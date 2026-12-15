//! 观察格式由产品定义。两个适配器使用相同的词表、字段约束和证据校验。
use crate::library::Result;
use serde_json::{json, Map, Value};
use std::{collections::HashSet, sync::LazyLock};

pub const VERSION: u32 = 4;
pub const PROMPT_VERSION: u32 = 4;
pub const OUTPUT: usize = 1600;
pub const PROMPT: &str = concat!(
    include_str!("prompt-v4.txt"),
    "\n",
    include_str!("../../src/taxonomy.json")
);
static VOCAB: LazyLock<Map<String, Value>> = LazyLock::new(|| {
    serde_json::from_str(include_str!("../../src/taxonomy.json")).expect("审美词表无效")
});

fn max_tags(key: &str) -> usize {
    if matches!(key, "density" | "medium" | "shape") {
        1
    } else {
        8
    }
}
fn array(labels: &Value, max: usize) -> Value {
    let ids: Vec<_> = labels.as_object().unwrap().keys().collect();
    json!({"type":"array","items":{"type":"string","enum":ids},"maxItems":max,"uniqueItems":true})
}
pub fn schema() -> Value {
    let mut props = json!({"reference":{"type":"string","enum":["image-1"]}});
    let mut required = vec!["reference"];
    for (key, spec) in VOCAB.iter() {
        let mut fields = json!({
            "status":{"type":"string","enum":["seen","unsure","na"]},
            "tags":array(&spec["tags"],max_tags(key)),
            "area":{"type":"string","minLength":1,"maxLength":40},
            "evidence":{"type":"string","minLength":4,"maxLength":120}
        });
        let mut names = vec!["status", "tags", "area", "evidence"];
        if key == "medium" {
            fields["materials"] = array(&spec["materials"], 6);
            names.push("materials");
        } else if key == "shape" {
            fields["inner"] = array(&spec["tags"], 5);
            names.push("inner");
        }
        props[key] = json!({"type":"object","properties":fields,"required":names,"additionalProperties":false});
        required.push(key);
    }
    json!({"type":"object","properties":props,"required":required,"additionalProperties":false})
}

fn labels_ok(values: &Value, labels: &Value, limit: usize, required: bool) -> bool {
    let Some(ids) = values.as_array() else {
        return false;
    };
    let mut seen = HashSet::new();
    ids.len() <= limit
        && (!required || !ids.is_empty())
        && ids.iter().all(|v| {
            v.as_str()
                .is_some_and(|id| labels.get(id).is_some() && seen.insert(id))
        })
}

pub fn validate(data: &Value) -> Result<()> {
    if data["reference"] != "image-1" || data.as_object().map(Map::len) != Some(VOCAB.len() + 1) {
        return Err("作品引用不匹配或九维观察不完整，请单项重试".into());
    }
    for (key, spec) in VOCAB.iter() {
        let item = &data[key];
        let name = spec["name"].as_str().unwrap();
        let status = item["status"].as_str().unwrap_or("");
        let medium = key == "medium";
        if !matches!(status, "seen" | "unsure" | "na")
            || item.as_object().map(Map::len) != Some(if medium || key == "shape" { 5 } else { 4 })
        {
            return Err(format!("{name}的观察状态或字段无效").into());
        }
        let length = |k: &str| item[k].as_str().unwrap_or("").trim().chars().count();
        if !(1..=40).contains(&length("area")) || !(4..=120).contains(&length("evidence")) {
            return Err(format!("{name}缺少有效的区域或画面依据").into());
        }
        let cap = if status == "na" { 0 } else { max_tags(key) };
        if !labels_ok(&item["tags"], &spec["tags"], cap, status == "seen")
            || (key == "shape"
                && !labels_ok(
                    &item["inner"],
                    &spec["tags"],
                    if status == "na" { 0 } else { 5 },
                    false,
                ))
            || (medium
                && !labels_ok(
                    &item["materials"],
                    &spec["materials"],
                    if status == "na" { 0 } else { 6 },
                    false,
                ))
        {
            return Err(format!("{name}标签不在词表内、重复或与状态不符").into());
        }
    }
    Ok(())
}

pub fn parse(content: &str) -> Result<Value> {
    let data: Value = serde_json::from_str(content).map_err(|_| "模型没有返回有效 JSON，请重试")?;
    validate(&data)?;
    Ok(data)
}

#[cfg(test)]
pub fn fixture() -> Value {
    serde_json::from_str(include_str!("../../tests/fixtures/m31.json")).unwrap()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn replay_flash_observations() {
        let mut valid = 0;
        let mut failures = vec![];
        for line in include_str!("../../docs/m31-v4.jsonl").lines() {
            let record: Value = serde_json::from_str(line).unwrap();
            if record["result"].is_null() {
                assert!(record["error"].is_string());
                failures.push(record["sample"].as_str().unwrap().to_owned());
            } else {
                validate(&record["result"]["fields"]).unwrap();
                assert!(record["error"].is_null());
                valid += 1;
            }
        }
        assert_eq!(valid, 28);
        assert_eq!(failures, ["photo-gravel.png", "web-1.png"]);
    }

    #[test]
    fn nine_dimensions_and_evidence() {
        let good = fixture();
        validate(&good).unwrap();
        assert_eq!(VOCAB.len(), 9);
        assert_eq!(schema()["required"].as_array().unwrap().len(), 10);
        for key in VOCAB.keys() {
            let mut missing = good.clone();
            missing.as_object_mut().unwrap().remove(key);
            assert!(validate(&missing).is_err());
            for (field, bad) in [
                ("area", json!(" ")),
                ("evidence", json!(" ")),
                ("status", json!("liked")),
                ("tags", json!(["bogus"])),
            ] {
                let mut row = good.clone();
                row[key][field] = bad;
                assert!(validate(&row).is_err());
            }
        }
        for (k, v) in [
            ("shape", json!(["organic", "organic"])),
            ("density", json!(["dense", "sparse"])),
            ("typography", json!(["serif"])),
            ("medium", json!(["web", "photo"])),
            ("color", json!([])),
        ] {
            let mut row = good.clone();
            row[k]["tags"] = v;
            assert!(validate(&row).is_err());
        }
        let mut row = good.clone();
        row["medium"]["materials"] = json!(["web"]);
        assert!(validate(&row).is_err());
        let mut row = good;
        row["mood"]["preference"] = json!(true);
        assert!(validate(&row).is_err());
    }
}
