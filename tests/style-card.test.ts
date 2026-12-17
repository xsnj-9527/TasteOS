import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import {
  buildStyleCardFromTaste,
  diffStyleCard,
  hasOriginalEvidence,
  nextCardId,
  parseStyleCard,
  serializeStyleCard,
} from "../src/styleCard.ts"

test("兼容解析真实旧卡并无损往返保留未知字段与原图缺失提示", () => {
  const raw = readFileSync("tests/fixtures/m4/cosmos-poster-taste.md", "utf8")
  const parsed = parseStyleCard(raw, "cosmos-poster-taste.md")

  assert.equal(parsed.meta.id, "cosmos-poster-taste")
  assert.equal(parsed.meta.kind, "taste-cluster")
  assert.equal(parsed.meta.evidence.total, 24)
  assert.equal(parsed.meta.evidence.analyzed, 22)
  assert.equal(parsed.meta.confidence, "medium")
  assert.equal(hasOriginalEvidence(parsed), false)
  assert.ok(parsed.unknownFields.atlas_schema.includes("taste-atlas/v2"))
  assert.ok(parsed.unknownFields.review_notes.includes("档案保留原注"))
  assert.ok(parsed.unknownFields.custom_metrics.includes("inter_rater: 0.86"))

  // 模拟用户编辑标题和正文，再导出并重新导入
  const edited = {
    ...parsed,
    meta: { ...parsed.meta, title: "Cosmos 丝网植物海报簇（已复核）" },
    body: parsed.body + "\n- 新增补充：封面允许局部有机曲线边框。",
  }
  const exported = serializeStyleCard(edited)
  const reimported = parseStyleCard(exported, "cosmos-exported.md")

  assert.equal(reimported.meta.title, "Cosmos 丝网植物海报簇（已复核）")
  assert.equal(reimported.meta.evidence.total, 24)
  assert.equal(reimported.meta.evidence.analyzed, 22)
  assert.equal(reimported.unknownFields.atlas_schema, parsed.unknownFields.atlas_schema)
  assert.equal(reimported.unknownFields.review_notes, parsed.unknownFields.review_notes)
  assert.equal(reimported.unknownFields.custom_metrics, parsed.unknownFields.custom_metrics)
  assert.match(reimported.body, /新增补充：封面允许局部有机曲线边框/)
})

test("单样本风格卡强制限制置信度为 low 并正确计算重名差异", () => {
  const raw = readFileSync("tests/fixtures/m4/swiss-grid-editorial.md", "utf8")
  const swiss = parseStyleCard(raw)

  assert.equal(swiss.meta.kind, "form")
  assert.equal(swiss.meta.evidence.analyzed, 1)
  assert.equal(swiss.meta.confidence, "low")
  assert.equal(swiss.confidenceAdjusted, true)
  assert.ok(swiss.unknownFields.upstream_hint.includes("单样本仅作结构试探"))

  const modified = parseStyleCard(
    raw
      .replace("title: 瑞士国际主义网格单张样本", "title: 瑞士网格新版")
      .replace("高对比度直边几何与严格栅格编排的单张形式记录", "修订后的单张记录"),
  )
  const diff = diffStyleCard(swiss, modified)
  assert.equal(diff.same, false)
  assert.ok(diff.fields.some((f) => f.field === "title" && f.after === "瑞士网格新版"))
  assert.equal(diff.sameBody, false)
  assert.equal(diff.addedLines.length, 1)
  assert.equal(diff.removedLines.length, 1)
})

test("拒绝非法卡片并从个人已确认品味构建脱敏风格卡", () => {
  assert.throws(() => parseStyleCard("# 无头部文件"), /YAML/)
  assert.throws(
    () => parseStyleCard("---\nid: ../bad\ntitle: 测试\nkind: form\n---\n"),
    /有效 id/,
  )
  assert.throws(
    () => parseStyleCard("---\nid: bad-kind\ntitle: 测试\nkind: unknown\n---\n"),
    /kind 无效/,
  )

  const localSource = parseStyleCard(
    "---\nid: leak-check\ntitle: 路径脱敏\nkind: creator\nsources:\n  - D:\\private\\secret\\demo.jpg\n---\n\n正文\n",
  )
  const exported = serializeStyleCard(localSource)
  assert.doesNotMatch(exported, /D:\\private/)
  assert.match(exported, /demo\.jpg/)

  const built = buildStyleCardFromTaste({
    id: "my_poster_taste",
    title: "我的海报品味",
    kind: "taste-cluster",
    medium: "poster",
    works: [
      { id: 1, hash: "h1", name: "D:\\secret\\img1.jpg", colors: ["#faf9f5", "#b64325"] },
      { id: 2, hash: "h2", name: "img2.jpg", colors: ["#26251f", "#b64325"] },
    ],
    saved: [
      {
        id: 1,
        saved: 100,
        topic: "poster/texture/paper",
        value: {
          state: "confirmed",
          direction: "prefer",
          text: "我喜欢海报中的纸纹",
          project: "",
          basis: { total: 5, valid: 5, applicable: 5, support: [1, 2, 3], conflicts: [] },
        },
      },
      {
        id: 2,
        saved: 101,
        topic: "poster/color/warm",
        value: {
          state: "rejected",
          text: "暖调",
          project: "",
          basis: { total: 5, valid: 5, applicable: 5, support: [1, 2, 3], conflicts: [] },
        },
      },
    ],
    rounds: [],
  })

  const md = serializeStyleCard(built)
  assert.match(md, /prefer_tags:\n  - texture\/paper/)
  assert.doesNotMatch(md, /warm/)
  assert.doesNotMatch(md, /D:\\secret/)
})

test("80 位重名卡预留后缀空间并跳过已存在的副本", () => {
  const card = parseStyleCard(readFileSync("tests/fixtures/m4/swiss-grid-editorial.md","utf8"))
  const id = "a".repeat(80)
  const copy = nextCardId(id, [])
  assert.equal(copy.length,80)
  const cards = [id,copy].map(id => ({...card,meta:{...card.meta,id}}))
  assert.equal(nextCardId(id,cards), "a".repeat(78) + "-2")
})
