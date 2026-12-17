import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { buildStyleCardFromTaste, extractCardSignals, serializeStyleCard, parseStyleCard } from "../src/styleCard.ts"
import { auditBriefPrivacy, createStudioProject, generateBrief } from "../src/studio.ts"
import type { Saved } from "../src/taste.ts"
import type { Round } from "../src/refine.ts"

const cosmos = parseStyleCard(readFileSync("tests/fixtures/m4/cosmos-poster-taste.md", "utf8"))
const swiss = parseStyleCard(readFileSync("tests/fixtures/m4/swiss-grid-editorial.md", "utf8"))

const sampleSaved: Saved[] = [
  {
    id: 10,
    saved: 1700000000,
    topic: "poster/texture/paper",
    value: {
      state: "confirmed",
      direction: "prefer",
      text: "我喜欢海报中的纸纹",
      project: "",
      basis: { total: 8, valid: 8, applicable: 6, support: [1, 2, 3, 4], conflicts: [] },
    },
  },
  {
    id: 11,
    saved: 1700000001,
    topic: "poster/color/warm",
    value: {
      state: "rejected",
      text: "暖调",
      project: "",
      basis: { total: 8, valid: 8, applicable: 6, support: [1, 2, 3], conflicts: [] },
    },
  },
]

const sampleRounds: Round[] = [
  {
    id: "round-real",
    revision: 12,
    project: "",
    corpus: "curated",
    started: 1700000100,
    ended: 1700000200,
    current: null,
    votes: Array.from({ length: 5 }, (_, idx) => ({
      medium: "poster",
      axis: "shape",
      quality: 0.7,
      left: { work: idx + 1, observation: idx + 10, hash: `h-o-${idx}`, tag: "organic" },
      right: { work: idx + 20, observation: idx + 30, hash: `h-a-${idx}`, tag: "angular" },
      choice: idx % 2 === 0 ? "left" : "right",
      ...(idx % 2 === 1
        ? {
            left: { work: idx + 20, observation: idx + 30, hash: `h-a-${idx}`, tag: "angular" },
            right: { work: idx + 1, observation: idx + 10, hash: `h-o-${idx}`, tag: "organic" },
          }
        : {}),
      at: 1700000100 + idx,
    })),
    decisions: [{ key: "poster/shape/angular/organic/organic", state: "confirmed", at: 1700000210 }],
  },
  {
    id: "round-engineering",
    revision: 12,
    project: "",
    corpus: "engineering",
    started: 1700000050,
    ended: 1700000090,
    current: null,
    votes: Array.from({ length: 5 }, (_, idx) => ({
      medium: "web",
      axis: "color",
      quality: 0.8,
      left: { work: idx + 50, observation: idx + 60, hash: `eng-1-${idx}`, tag: "vivid" },
      right: { work: idx + 70, observation: idx + 80, hash: `eng-2-${idx}`, tag: "muted" },
      choice: idx % 2 === 0 ? "left" : "right",
      ...(idx % 2 === 1
        ? {
            left: { work: idx + 70, observation: idx + 80, hash: `eng-2-${idx}`, tag: "muted" },
            right: { work: idx + 50, observation: idx + 60, hash: `eng-1-${idx}`, tag: "vivid" },
          }
        : {}),
      at: 1700000050 + idx,
    })),
    decisions: [{ key: "web/color/muted/vivid/vivid", state: "confirmed", at: 1700000095 }],
  },
]

test("组合个人偏好、校准取舍与风格卡生成跨媒介简报并隔离工程与拒选项", () => {
  const project = createStudioProject({
    title: "个人电影观后感网站",
    medium: "web",
    intensity: "restrained",
    cardIds: ["cosmos-poster-taste"],
  })
  const result = generateBrief(project, {
    works: [
      { id: 1, hash: "abc", name: "D:\\personal\\my-secret.jpg", colors: ["#faf9f5", "#ef5221"] },
    ],
    saved: sampleSaved,
    rounds: sampleRounds,
    cards: [cosmos, swiss],
  })

  assert.equal(result.conflicts.length, 0)
  assert.ok(result.crossMediumCount > 0)
  assert.match(result.markdown, /# 个人电影观后感网站/)
  assert.match(result.markdown, /跨媒介推断（待验证）/)
  assert.match(result.markdown, /cosmos-poster-taste/)
  assert.match(result.markdown, /无本地原图/)
  assert.doesNotMatch(result.markdown, /D:\\personal/)
  assert.doesNotMatch(result.markdown, /my-secret\.jpg/)
  assert.doesNotMatch(result.markdown, /高饱和/)
  assert.equal(result.privacyIssues.length, 0)
})

test("检测互斥冲突并按裁决更新简报，且切换应用程度改变简报内容", () => {
  const base = createStudioProject({
    title: "建筑季刊展示站",
    medium: "web",
    intensity: "restrained",
    cardIds: ["cosmos-poster-taste", "swiss-grid-editorial"],
  })
  const unresolved = generateBrief(base, {
    works: [],
    saved: sampleSaved,
    rounds: sampleRounds,
    cards: [cosmos, swiss],
  })

  assert.ok(unresolved.conflicts.some((c) => c.id === "contrast:shape/angular+organic"))
  assert.ok(unresolved.conflicts.some((c) => c.id === "contrast:density/dense+sparse"))
  assert.ok(unresolved.unresolvedCount >= 2)

  // 选择改用次级方（直边几何）+ 切换应用程度为鲜明
  const resolved = generateBrief(
    {
      ...base,
      intensity: "expressive",
      resolutions: {
        "contrast:shape/angular+organic": { choice: "prefer_secondary" },
        "contrast:density/dense+sparse": { choice: "project_exception" },
      },
    },
    {
      works: [],
      saved: sampleSaved,
      rounds: sampleRounds,
      cards: [cosmos, swiss],
    },
  )

  assert.match(resolved.markdown, /已裁决 · 项目覆盖/)
  assert.match(resolved.markdown, /直边几何/)
  assert.match(resolved.markdown, /\[项目例外\]/)
  assert.notEqual(unresolved.markdown, resolved.markdown)
  assert.match(resolved.markdown, /鲜明/)
})


test("通用卡不扩展项目范围，说明与落选标签不会因往返变成偏好", () => {
  const card = buildStyleCardFromTaste({
    id:"personal", title:"通用", kind:"taste-cluster", medium:"poster", works:[],
    saved:sampleSaved.map(s => ({...s, value:{...s.value,project:"私有项目"}})),
    rounds:sampleRounds.map(r => ({...r,project:"私有项目"}))
  })
  card.body += "\n- 只作说明，纸纹与有机曲线"
  const recovered = parseStyleCard(serializeStyleCard(card))
  assert.deepEqual(extractCardSignals(recovered).preferTags, [])
  assert.equal(recovered.meta.evidence.analyzed, 0)
  assert.throws(() => parseStyleCard(serializeStyleCard(card).replace("id: personal","id: personal\nid: other")), /重复/)
})

test("敏感路径与凭据检查覆盖终稿和未知字段，不拦截正常网址", () => {
  for (const value of ["D:/私人/a.jpg", "D:\\私人\\a.jpg", "file:///a", "/home/me/a", "sk-"+"x".repeat(25)]) {
    assert.ok(auditBriefPrivacy("备注 "+value, []).length)
  }
  assert.deepEqual(auditBriefPrivacy("https://example.org/demo", []), [])
})

test("关闭个人来源不使用收藏色板，暗色背景自动选择白字", () => {
  const context = {works:[{id:1,name:"test",hash:"h",colors:["#010203"]}],saved:[],rounds:[],cards:[]}
  assert.doesNotMatch(generateBrief(createStudioProject({includeTaste:false}),context).markdown, /#010203/)
  assert.match(generateBrief(createStudioProject(),context).markdown, /#FFFFFF/)
})

test("多张卡提供同一特征时，冲突裁决须覆盖全部来源", () => {
  const clone = {...cosmos, meta:{...cosmos.meta,id:"extra"}}
  const project = createStudioProject({cardIds:[cosmos.meta.id,clone.meta.id,swiss.meta.id],medium:"poster",
    resolutions:{"contrast:shape/angular+organic":{choice:"prefer_secondary"}}})
  const result = generateBrief(project,{works:[],rounds:[],cards:[cosmos,clone,swiss],saved:[]})
  assert.doesNotMatch(result.markdown.split("## 避免项")[0],/有机曲线/)
})
