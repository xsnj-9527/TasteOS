// 只读导出 TasteOS 桌面个人档案（脱敏元数据）或校验已有 M3.4 档案快照。
import assert from "node:assert/strict"
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { basename, dirname, join } from "node:path"
import { DatabaseSync } from "node:sqlite"
import { buildProfileSnapshot, computeProfileDigest } from "../src/holdout.ts"

const args = process.argv.slice(2)
function flag(name) {
  const i = args.indexOf(name)
  return i >= 0 && i + 1 < args.length ? args[i + 1] : null
}

const verifyPath = flag("--verify")
if (verifyPath) {
  assert(existsSync(verifyPath), `快照文件不存在：${verifyPath}`)
  const snapshot = JSON.parse(readFileSync(verifyPath, "utf8"))
  assert.equal(snapshot.schema, 1, "不支持的档案快照版本")
  const digest = await computeProfileDigest(snapshot)
  console.log(
    JSON.stringify(
      {
        ok: true,
        source: snapshot.source,
        profileDigest: digest,
        totalWorks: snapshot.stats.totalWorks,
        validObservations: snapshot.stats.validObservations,
        confirmedTaste: snapshot.confirmedTaste.length,
        rejectedTaste: snapshot.rejectedTaste.length,
        calibrationTradeoffs: snapshot.calibrationTradeoffs.length,
        calibrationExplicitVotes: snapshot.calibrationExplicitVotes?.length ?? 0,
        likedWorks: snapshot.likedWorkHashes?.length ?? 0,
        observedFeatures: snapshot.observedFeatureProfile?.length ?? 0,
        relativeOrderings: snapshot.relativeOrderings.length,
        formalRounds: snapshot.neutralSummary.formalRoundCount,
        ignoredEngineeringRounds: snapshot.neutralSummary.ignoredEngineeringRounds,
      },
      null,
      2,
    ),
  )
  process.exit(0)
}

const desktopIdx = args.indexOf("--desktop")
const explicitDb = flag("--db")
const positionalDb = desktopIdx >= 0 && args[desktopIdx + 1] && !args[desktopIdx + 1].startsWith("--") ? args[desktopIdx + 1] : null
const defaultDb = join(process.env.LOCALAPPDATA ?? "", "studio.tasteos.desktop", "personal", "library.sqlite3")
const dbPath = explicitDb ?? positionalDb ?? defaultDb

if (!existsSync(dbPath)) {
  console.error(`未找到桌面个人数据库（不会自动创建）：${dbPath}`)
  console.error("可先在桌面端导入并分析个人收藏，或在 m331-refine.html 点击「导出 M3.4 档案」。")
  process.exit(1)
}

const outPath = flag("--out") ?? "src-tauri/target/m34-profile-snapshot.json"
const project = flag("--project") ?? ""

const db = new DatabaseSync(dbPath, { readOnly: true })
let snapshot
try {
  const worksRows = db
    .prepare("SELECT id, path, hash, colors, version, note FROM works WHERE hash IS NOT NULL ORDER BY id ASC")
    .all()
  const works = worksRows.map((row) => ({
    id: Number(row.id),
    name: basename(String(row.path)),
    hash: String(row.hash),
    colors: JSON.parse(String(row.colors || "[]")),
    sampler: Number(row.version || 0),
    note: String(row.note || ""),
  }))

  const obsRows = db
    .prepare(
      "SELECT id, work_id, hash, model, sampler, schema_v, review, result FROM observations WHERE schema_v = 4 AND result IS NOT NULL ORDER BY id DESC",
    )
    .all()
  const history = obsRows.map((row) => {
    let parsed = null
    try {
      parsed = JSON.parse(String(row.result))
    } catch {
      parsed = null
    }
    return {
      id: Number(row.id),
      workId: Number(row.work_id),
      hash: String(row.hash),
      model: String(row.model),
      sampler: Number(row.sampler),
      schema: Number(row.schema_v),
      review: row.review ? JSON.parse(String(row.review)) : null,
      fields: parsed?.fields ?? null,
    }
  })

  const tasteRows = db
    .prepare(
      "SELECT id, topic, saved, data FROM taste_events WHERE id IN (SELECT max(id) FROM taste_events WHERE undone IS NULL GROUP BY topic) ORDER BY id DESC",
    )
    .all()
  const saved = tasteRows.map((row) => ({
    id: Number(row.id),
    topic: String(row.topic),
    saved: Number(row.saved),
    value: JSON.parse(String(row.data)),
  }))

  const calRows = db.prepare("SELECT data FROM calibration ORDER BY rowid DESC").all()
  const rounds = calRows.map((row) => JSON.parse(String(row.data)))

  snapshot = buildProfileSnapshot("desktop-personal", works, history, saved, rounds, project)
} finally {
  db.close()
}

const digest = await computeProfileDigest(snapshot)
mkdirSync(dirname(outPath), { recursive: true })
writeFileSync(outPath, JSON.stringify(snapshot, null, 2))
console.log(
  `已只读导出桌面个人 M3.4 档案快照至 ${outPath}（摘要 ${digest.slice(0, 12)}，作品 ${snapshot.stats.totalWorks}，有效观察 ${snapshot.stats.validObservations}，已确认品味 ${snapshot.confirmedTaste.length}，校准取舍 ${snapshot.calibrationTradeoffs.length}，明确成对投票 ${snapshot.calibrationExplicitVotes?.length ?? 0}，隔离工程轮次 ${snapshot.neutralSummary.ignoredEngineeringRounds}）`,
)
