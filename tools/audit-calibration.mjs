import { createHash } from "node:crypto"
import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import assert from "node:assert/strict"
import palette from "../tests/fixtures/m33-colors.json" with { type: "json" }
import { discover } from "../src/taste.ts"
import { coverage, options } from "../src/refine.ts"

function auditJsonlCorpus(jsonlPath, colorsMap, label) {
  const raw = readFileSync(jsonlPath, "utf8")
    .trim()
    .split(/\r?\n/)
    .map((line, i) => {
      const record = JSON.parse(line)
      return {
        ...record,
        id: i + 1,
        workId: i + 1,
        src: "fixture",
        colors: colorsMap[record.hash] ?? [],
        fields: record.result?.fields ?? null,
      }
    })

  const pool = discover(raw, raw)
  const opts = options(pool, [], "")
  const report = coverage(opts)
  console.log(`=== ${label}（${raw.length} 图，有效 ${pool.valid}）覆盖度审计 ===`)
  console.log(
    `目标对照总数：${report.totalTargets}　可配对组合：${report.totalOptions}　满足发现门槛（独立图对≥5 且 q≥0.55 独立图对≥4）：${report.reachableTargets} / ${report.totalTargets}`,
  )
  console.table(
    report.rows.map((r) => ({
      target: r.target,
      independentSides: `${r.leftCount} / ${r.rightCount}`,
      totalPairs: r.totalPairs,
      highQualityPairs: r.highQualityPairs,
      maxDisjointAll: r.maxDisjointPairs,
      maxDisjointHigh: r.maxDisjointHigh,
      reachable: r.reachable ? "达标" : "不足",
    })),
  )
  return { pool, report }
}

function auditPilot() {
  const dir = "assets/calibration/pilot"
  const manifestPath = join(dir, "manifest.json")
  if (!existsSync(manifestPath)) return { present: false }
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"))
  const sha = (buf) => createHash("sha256").update(buf).digest("hex")
  const categories = new Map()
  const axes = new Set()
  let imageCount = 0

  for (const g of manifest.groups) {
    assert.equal(g.status, "ready", `${g.id} 状态应为 ready`)
    assert.equal(g.items.length, 2, `${g.id} 必须为 2 张图`)
    categories.set(g.category, (categories.get(g.category) ?? 0) + 1)
    axes.add(`${g.taxonomyMedium}/${g.axis}`)
    for (const item of g.items) {
      const p = join(dir, item.file)
      assert(existsSync(p), `缺少文件 ${p}`)
      const buf = readFileSync(p)
      assert.equal(sha(buf), item.sha256, `${item.file} SHA-256 校验失败`)
      assert.equal(buf.length, item.bytes, `${item.file} 字节校验失败`)
      imageCount++
    }
  }

  return {
    present: true,
    version: manifest.version,
    groups: manifest.groups.length,
    images: imageCount,
    categories: Object.fromEntries(categories),
    axes: [...axes],
  }
}

function auditCuratedV1() {
  const dir = "assets/calibration/v1"
  const manifestPath = join(dir, "manifest.json")
  if (!existsSync(manifestPath)) return { present: false }
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"))
  const sha = (buf) => createHash("sha256").update(buf).digest("hex")
  const categories = new Map()
  const byTarget = new Map()
  let imageCount = 0

  for (const g of manifest.groups) {
    assert.equal(g.status, "ready", `${g.id} 状态应为 ready`)
    assert.equal(g.items.length, 2, `${g.id} 必须为 2 张图`)
    categories.set(g.category, (categories.get(g.category) ?? 0) + 1)
    const targetKey = `${g.taxonomyMedium}/${g.axis}/${[...g.contrastTags].sort().join("/")}`
    byTarget.set(targetKey, (byTarget.get(targetKey) ?? 0) + 1)
    for (const item of g.items) {
      const p = join(dir, item.file)
      assert(existsSync(p), `缺少文件 ${p}`)
      const buf = readFileSync(p)
      assert.equal(sha(buf), item.sha256, `${item.file} SHA-256 校验失败`)
      assert.equal(buf.length, item.bytes, `${item.file} 字节校验失败`)
      imageCount++
    }
  }

  const out = {
    present: true,
    version: manifest.version,
    groups: manifest.groups.length,
    images: imageCount,
    categories: Object.fromEntries(categories),
    targets: Object.fromEntries(byTarget),
  }

  const obsPath = "docs/m331-v1-deepseek.jsonl"
  const colorsPath = join(dir, "colors.json")
  if (existsSync(obsPath) && existsSync(colorsPath)) {
    const colorsMap = JSON.parse(readFileSync(colorsPath, "utf8"))
    const { report } = auditJsonlCorpus(obsPath, colorsMap, "M3.3.1 高质量校准库（DeepSeek v4 实测）")
    out.coverage = {
      totalTargets: report.totalTargets,
      reachableTargets: report.reachableTargets,
      totalOptions: report.totalOptions,
    }
  }
  return out
}

const dev = auditJsonlCorpus("docs/m31-v4.jsonl", palette, "工程开发样本（v4 观察）")
assert.equal(dev.report.totalTargets, 19, "预期工程样本为 19 个目标对照")
assert.equal(dev.report.reachableTargets, 1, "预期工程样本仅 1 个目标对照达到发现门槛")

const pilot = auditPilot()
console.log("\n=== M3.3.1 首批高质量校准样图清单校验 ===")
console.log(pilot)
if (pilot.present) {
  assert.equal(pilot.groups, 8, "首批精品对照应为 8 组")
  assert.equal(pilot.images, 16, "首批精品样图应为 16 张")
}

const curated = auditCuratedV1()
if (curated.present) {
  console.log("\n=== M3.3.1 完整高质量校准库（v1）清单校验 ===")
  console.log(curated)
  assert.equal(curated.groups, 48, "v1 校准库应为 48 组")
  assert.equal(curated.images, 96, "v1 校准库应为 96 张")
}
