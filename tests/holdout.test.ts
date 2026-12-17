import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import {
  buildArmPrompt,
  buildProfileSnapshot,
  canonicalJson,
  checkLeakage,
  computeHoldoutDigest,
  evaluateHoldout,
  hammingDistanceHex64,
  mcnemarExactP,
  sealAnswers,
  sealPredictions,
  seededShufflePairs,
  toCanonicalHumanChoice,
  toCanonicalPredictionChoice,
  verifyAnswerSeal,
  verifyPredictionSeal,
  wilsonCI,
  type ArmPrediction,
  type HoldoutManifest,
  type HumanAnswer,
} from "../src/holdout.ts"
import { type Artwork, type Saved, type Source } from "../src/taste.ts"
import { type Round } from "../src/refine.ts"
import engineeringHashes from "../src/engineering-hashes.json" with { type: "json" }

const fixtureNine = JSON.parse(readFileSync("tests/fixtures/m31.json", "utf8"))

function makeManifest(count = 6): HoldoutManifest {
  return {
    version: "m34-unit-v1",
    created: "2026-12-15",
    pairs: Array.from({ length: count }, (_, i) => ({
      id: `h-${String(i + 1).padStart(2, "0")}`,
      medium: i % 2 === 0 ? "海报" : "摄影",
      a: {
        id: `h-${i + 1}-a`,
        file: `h-${i + 1}-a.jpg`,
        sha256: `${(i + 10).toString(16).padStart(2, "0")}`.repeat(32),
        bytes: 1024 + i,
        width: 800,
        height: 1000,
      },
      b: {
        id: `h-${i + 1}-b`,
        file: `h-${i + 1}-b.jpg`,
        sha256: `${(i + 40).toString(16).padStart(2, "0")}`.repeat(32),
        bytes: 2048 + i,
        width: 800,
        height: 1000,
      },
    })),
  }
}

test("canonicalJson、双向 SHA-256 封存与防篡改校验", async () => {
  assert.equal(canonicalJson({ b: 2, a: { d: 4, c: 3 } }), '{"a":{"c":3,"d":4},"b":2}')
  const manifest = makeManifest(4)
  const holdoutDigest = await computeHoldoutDigest(manifest)

  const answers: HumanAnswer[] = manifest.pairs.map((p, i) => ({
    pairId: p.id,
    order: i,
    swapped: i % 2 === 1,
    presentedChoice: "left",
    canonicalChoice: toCanonicalHumanChoice("left", i % 2 === 1),
    at: 1000 + i,
  }))
  const sealed = await sealAnswers(holdoutDigest, 20261215, answers, 5000)
  assert.deepEqual(await verifyAnswerSeal(sealed), { ok: true })

  const tampered = structuredClone(sealed)
  tampered.answers[0].canonicalChoice = "b"
  const check = await verifyAnswerSeal(tampered)
  assert.equal(check.ok, false)

  const preds: ArmPrediction[] = manifest.pairs.map((p, i) => ({
    arm: "A",
    pairId: p.id,
    swapped: false,
    rawChoice: "left",
    canonicalChoice: toCanonicalPredictionChoice("left", false),
    rationale: "对比构图平衡",
    citedEvidence: ["左图居中"],
    error: null,
    model: "mock",
    reportedModel: "mock",
    ms: 10,
    usage: { input: 100, hits: 50, output: 30, highCny: 0.001 },
  }))
  const sealedPred = await sealPredictions(holdoutDigest, "p".repeat(64), 20261215, "mock", ["A"], preds, 6000)
  assert.deepEqual(await verifyPredictionSeal(sealedPred), { ok: true })

  const tamperedPred = structuredClone(sealedPred)
  tamperedPred.predictions[0].canonicalChoice = "b"
  assert.equal((await verifyPredictionSeal(tamperedPred)).ok, false)
})

test("确定性洗牌与换边映射往返准确", () => {
  const manifest = makeManifest(10)
  const run1 = seededShufflePairs(manifest, 9988)
  const run2 = seededShufflePairs(manifest, 9988)
  assert.deepEqual(run1, run2)
  assert(run1.some((x) => x.swapped) && run1.some((x) => !x.swapped))

  assert.equal(toCanonicalHumanChoice("left", false), "a")
  assert.equal(toCanonicalHumanChoice("left", true), "b")
  assert.equal(toCanonicalHumanChoice("right_only", false), "b_only")
  assert.equal(toCanonicalHumanChoice("right_only", true), "a_only")
  assert.equal(toCanonicalHumanChoice("neither", true), "neither")
  assert.equal(toCanonicalPredictionChoice("abstain", true), "abstain")
  assert.equal(toCanonicalPredictionChoice("right", true), "a")
})

test("四库防泄漏检查精准拦截精确重用、内部重复与 dHash 近似图", () => {
  const clean = makeManifest(3)
  const cleanDHashes = Object.fromEntries([
    [clean.pairs[0].a.sha256, "0000000000000000"],
    [clean.pairs[0].b.sha256, "ffff000000000000"],
    [clean.pairs[1].a.sha256, "0000ffff00000000"],
    [clean.pairs[1].b.sha256, "00000000ffff0000"],
    [clean.pairs[2].a.sha256, "000000000000ffff"],
    [clean.pairs[2].b.sha256, "f0f0f0f00f0f0f0f"],
  ])
  const okRes = checkLeakage({
    manifest: clean,
    forbiddenExact: [{ pool: "engineering", sample: "e1.png", sha256: engineeringHashes[0] }],
    forbiddenDHashes: [{ pool: "calibration", sample: "c1.jpg", dhash: "5555555555555555" }],
    holdoutDHashes: cleanDHashes,
  })
  assert.equal(okRes.ok, true)

  const exactLeak = structuredClone(clean)
  exactLeak.pairs[1].b.sha256 = engineeringHashes[0]
  const exactRes = checkLeakage({
    manifest: exactLeak,
    forbiddenExact: [{ pool: "engineering", sample: "e1.png", sha256: engineeringHashes[0] }],
    forbiddenDHashes: [],
    holdoutDHashes: {},
  })
  assert.equal(exactRes.ok, false)
  assert.equal(exactRes.exactViolations.length, 1)

  const nearDHashes = { ...cleanDHashes, [clean.pairs[0].a.sha256]: "5555555555555554" }
  assert.equal(hammingDistanceHex64("5555555555555555", "5555555555555554"), 1)
  const nearRes = checkLeakage({
    manifest: clean,
    forbiddenExact: [],
    forbiddenDHashes: [{ pool: "calibration", sample: "c1.jpg", dhash: "5555555555555555" }],
    holdoutDHashes: nearDHashes,
  })
  assert.equal(nearRes.ok, false)
  assert.equal(nearRes.nearDuplicateViolations.length, 1)
})

test("buildProfileSnapshot 隔离工程历史并构建严格隔离的 A/B/C/D 提示词", () => {
  const works: Array<Artwork & { note?: string }> = [
    { id: 1, name: "poster-x.jpg", src: "mem", hash: "h1", colors: ["#112233"], note: "植物丝网" },
    { id: 2, name: "poster-y.jpg", src: "mem", hash: "h2", colors: ["#445566"] },
    { id: 3, name: "poster-z.jpg", src: "mem", hash: "h3", colors: ["#778899"], note: "建筑曲线" },
  ]
  const history: Source[] = [
    { id: 1, workId: 1, hash: "h1", sampler: 1, schema: 4, model: "deepseek-flash", review: null, fields: fixtureNine },
    { id: 2, workId: 2, hash: "h2", sampler: 1, schema: 4, model: "deepseek-flash", review: null, fields: fixtureNine },
    { id: 3, workId: 3, hash: "h3", sampler: 1, schema: 4, model: "deepseek-flash", review: null, fields: fixtureNine },
  ]
  const saved: Saved[] = [
    {
      id: 1,
      saved: 100,
      topic: "poster/shape/organic",
      value: {
        state: "confirmed",
        direction: "prefer",
        text: "我喜欢海报中的有机曲线",
        project: "",
        basis: { total: 3, valid: 3, applicable: 3, support: [1, 3], conflicts: [2] },
      },
    },
    {
      id: 2,
      saved: 101,
      topic: "poster/color/warm",
      value: {
        state: "rejected",
        text: "我喜欢海报中的暖色",
        project: "",
        basis: { total: 3, valid: 3, applicable: 3, support: [1], conflicts: [] },
      },
    },
  ]

  const engRound: Round = {
    id: "eng-1",
    revision: 1,
    project: "旧工程测试",
    corpus: "engineering",
    started: 10,
    current: null,
    votes: [
      {
        medium: "poster",
        axis: "shape",
        left: { work: 1, observation: 1, hash: "h1", tag: "organic" },
        right: { work: 2, observation: 2, hash: "h2", tag: "angular" },
        quality: 0.8,
        choice: "right",
        at: 11,
      },
    ],
    decisions: [{ key: "poster/shape/angular/organic/organic", state: "confirmed", at: 20 }],
  }
  const formalRound1: Round = {
    id: "cur-1",
    revision: 2,
    project: "展览",
    corpus: "curated",
    started: 30,
    current: null,
    votes: [
      {
        medium: "poster",
        axis: "shape",
        left: { work: 1, observation: 1, hash: "h1", tag: "organic" },
        right: { work: 2, observation: 2, hash: "h2", tag: "angular" },
        quality: 0.85,
        choice: "left",
        at: 30,
      },
      {
        medium: "poster",
        axis: "texture",
        left: { work: 2, observation: 2, hash: "h2", tag: "rough" },
        right: { work: 3, observation: 3, hash: "h3", tag: "smooth" },
        quality: 0.8,
        choice: "left_only",
        at: 31,
      },
      {
        medium: "poster",
        axis: "texture",
        left: { work: 1, observation: 1, hash: "h1", tag: "rough" },
        right: { work: 2, observation: 2, hash: "h2", tag: "smooth" },
        quality: 0.8,
        choice: "neither",
        at: 32,
      },
    ],
    decisions: [],
  }
  const formalRound2: Round = {
    id: "cur-2",
    revision: 2,
    project: "展览",
    corpus: "curated",
    started: 40,
    current: null,
    votes: [
      {
        medium: "poster",
        axis: "shape",
        left: { work: 2, observation: 2, hash: "h2", tag: "angular" },
        right: { work: 3, observation: 3, hash: "h3", tag: "organic" },
        quality: 0.85,
        choice: "right",
        at: 41,
      },
      {
        medium: "poster",
        axis: "color",
        left: { work: 1, observation: 1, hash: "h1", tag: "warm" },
        right: { work: 3, observation: 3, hash: "h3", tag: "cool" },
        quality: 0.7,
        choice: "both",
        at: 42,
      },
    ],
    decisions: [],
  }

  const snap = buildProfileSnapshot(
    "curated-browser",
    works,
    history,
    saved,
    [engRound, formalRound1, formalRound2],
    "展览",
  )
  const outside = buildProfileSnapshot("curated-browser", works, history, saved.map(s => ({...s, value:{...s.value, project:"展览"}})), [formalRound1, formalRound2], "别的项目")
  assert.equal(outside.confirmedTaste.length, 0)
  assert.equal(outside.rejectedTaste.length, 0)
  assert.equal(outside.neutralSummary.formalRoundCount, 0)
  assert.deepEqual(outside.observedFeatureProfile, [])
  assert.doesNotMatch(buildArmPrompt("B", {pairId:"p",medium:"海报"}, outside), /poster-x/)
  const local = {...snap, source:"desktop-personal" as const, works: snap.works.map(w => ({...w,note:"个人记录"}))}
  assert.doesNotMatch(buildArmPrompt("B", {pairId:"p",medium:"海报"}, local), /poster-x|个人记录/)
  const first = formalRound1.votes.find(v => v.choice==="left" || v.choice==="right")!
  const tie = {...formalRound1, votes:[first, {...first,choice:first.choice==="left"?"right" as const:"left" as const}]}
  assert.deepEqual(buildProfileSnapshot("curated-browser", works, history, [], [tie], "展览").calibrationExplicitVotes, [])
  assert.equal(snap.neutralSummary.ignoredEngineeringRounds, 1)
  assert.equal(snap.neutralSummary.formalRoundCount, 2)
  assert.equal(snap.neutralSummary.bothCount, 1)
  assert.equal(snap.neutralSummary.neitherCount, 1)
  assert.equal(snap.relativeOrderings.length, 1)
  assert.equal(snap.calibrationTradeoffs.length, 0)

  assert.deepEqual(snap.likedWorkHashes?.sort(), ["h1", "h3"])
  assert.equal(snap.calibrationExplicitVotes?.length, 1)
  assert.equal(snap.calibrationExplicitVotes?.[0].preferredLabel, "有机曲线")
  assert.equal(snap.calibrationExplicitVotes?.[0].wins, 2)
  assert.equal(snap.calibrationExplicitVotes?.[0].losses, 0)
  assert.equal(snap.calibrationExplicitVotes?.[0].rounds, 2)
  assert((snap.observedFeatureProfile?.length ?? 0) > 0)
  assert(!snap.observedFeatureProfile?.some((o) => o.axis === "情绪"))

  const meta = { pairId: "h-01", medium: "海报", project: "展览" }
  const promptA = buildArmPrompt("A", meta, null)
  const promptB = buildArmPrompt("B", meta, snap)
  const promptC = buildArmPrompt("C", meta, snap)
  const promptD = buildArmPrompt("D", meta, snap)

  assert(!promptA.includes("poster-x.jpg") && !promptA.includes("我喜欢海报中的有机曲线"))
  assert(
    promptB.includes("poster-x.jpg") &&
      promptB.includes("poster-z.jpg") &&
      !promptB.includes("poster-y.jpg") &&
      !promptB.includes("我喜欢海报中的有机曲线") &&
      !promptB.includes("结构化九维特征观察"),
  )
  assert(
    promptC.includes("我喜欢海报中的有机曲线") &&
      promptC.includes("结构化九维特征观察") &&
      !promptC.includes("跨轮次明确「更喜欢」") &&
      !promptC.includes("相对排序参照"),
  )
  assert(
    promptD.includes("2 胜 / 0 负 · 共 2 轮") &&
      promptD.includes("仅相对更好") &&
      promptD.includes("都不喜欢 1 组"),
  )
})

test("evaluateHoldout 指标、Wilson CI、McNemar 检验与退步案例追踪", async () => {
  const manifest = makeManifest(6)
  const holdoutDigest = await computeHoldoutDigest(manifest)
  const choices: Array<"left" | "right" | "left_only" | "both" | "neither" | "skip"> = [
    "left",
    "left",
    "right",
    "left_only",
    "neither",
    "skip",
  ]
  const answers: HumanAnswer[] = manifest.pairs.map((p, i) => ({
    pairId: p.id,
    order: i,
    swapped: false,
    presentedChoice: choices[i],
    canonicalChoice: toCanonicalHumanChoice(choices[i], false),
    at: 100 + i,
  }))
  const sealedA = await sealAnswers(holdoutDigest, 1, answers, 200)

  // explicit 为前 3 题: a, a, b；第 4 题为 a_only
  const makeArm = (arm: "B" | "C" | "D", picks: Array<"left" | "right" | "abstain">): ArmPrediction[] =>
    manifest.pairs.map((p, i) => ({
      arm,
      pairId: p.id,
      swapped: false,
      rawChoice: picks[i],
      canonicalChoice: picks[i] === "abstain" ? "abstain" : picks[i] === "left" ? "a" : "b",
      rationale: `${arm}-${p.id}`,
      citedEvidence: [],
      error: null,
      model: "mock",
      reportedModel: "mock",
      ms: 5,
      usage: { input: 10, hits: 0, output: 5, highCny: 0.001 },
    }))

  const preds: ArmPrediction[] = [
    // Arm B: 命中 1/3 (a, b错, a错), a_only 命中
    ...makeArm("B", ["left", "right", "left", "left", "left", "right"]),
    // Arm C: 命中 2/3 (a, a, a错) -> 相比 B +1 改进 (pair 2), 0 退步
    ...makeArm("C", ["left", "left", "left", "right", "left", "right"]),
    // Arm D: 命中 2/3 (b退步!, a, b改进!) -> 相比 C +1 改进 -1 退步 (pair 1 退步必须保留)
    ...makeArm("D", ["right", "left", "right", "left", "left", "right"]),
  ]
  const sealedP = await sealPredictions(holdoutDigest, "p".repeat(64), 1, "mock", ["B", "C", "D"], preds, 300)

  const duplicate = await sealAnswers(holdoutDigest, 1, [answers[1], ...answers.slice(1)], 200)
  await assert.rejects(evaluateHoldout(manifest, duplicate, sealedP), /重复/)
  const flipped = await sealAnswers(holdoutDigest, 1, [{...answers[0], swapped:true}, ...answers.slice(1)], 200)
  await assert.rejects(evaluateHoldout(manifest, flipped, sealedP), /左右映射/)
  const bad = await sealPredictions(holdoutDigest, "p".repeat(64), 1, "mock", ["B","C","D"], [preds[1],...preds.slice(1)], 300)
  await assert.rejects(evaluateHoldout(manifest, sealedA, bad), /重复/)
  const report = await evaluateHoldout(manifest, sealedA, sealedP)
  assert.deepEqual(report.humanBreakdown, { explicit: 3, relativeOnly: 1, both: 0, neither: 1, skip: 1 })
  assert.equal(report.arms[0].explicitHits, 1)
  assert.equal(report.arms[0].relativeOnlyHits, 1)
  assert.equal(report.arms[1].explicitHits, 2)
  assert.equal(report.arms[2].explicitHits, 2)

  const dVsC = report.comparisons.find((c) => c.baseArm === "C" && c.targetArm === "D")!
  assert.equal(dVsC.improved, 1)
  assert.equal(dVsC.regressed, 1)
  assert.equal(dVsC.regressionCases.length, 1)
  assert.equal(dVsC.regressionCases[0].pairId, "h-01")

  const ci = wilsonCI(2, 3)
  assert(ci[0] > 0.2 && ci[1] < 0.99)
  assert.equal(mcnemarExactP(0, 0), 1)
  assert(mcnemarExactP(6, 0) < 0.05)

  const wrongManifest = makeManifest(7)
  await assert.rejects(() => evaluateHoldout(wrongManifest, sealedA, sealedP), /不匹配/)
})
