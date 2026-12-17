import { caption, dimensions, names, type Feature } from "./observations.ts"
import { active, findings, isEngineeringRound, relativeOrderings, target, type Round } from "./refine.ts"
import { describe, discover, effective, type Artwork, type Saved, type Source } from "./taste.ts"

export type HoldoutItem = {
  id: string
  file: string
  sha256: string
  bytes: number
  width: number
  height: number
  title?: string
}

export type HoldoutPair = {
  id: string
  medium: string
  category?: string
  note?: string
  a: HoldoutItem
  b: HoldoutItem
}

export type HoldoutManifest = {
  version: string
  created: string
  pairs: HoldoutPair[]
}

export type HumanPresentedChoice =
  | "left"
  | "right"
  | "left_only"
  | "right_only"
  | "both"
  | "neither"
  | "skip"

export type CanonicalHumanChoice =
  | "a"
  | "b"
  | "a_only"
  | "b_only"
  | "both"
  | "neither"
  | "skip"

export type HumanAnswer = {
  pairId: string
  order: number
  swapped: boolean
  presentedChoice: HumanPresentedChoice
  canonicalChoice: CanonicalHumanChoice
  at: number
}

export type SealedAnswers = {
  schema: 1
  holdoutDigest: string
  seed: number
  sealedAt: number
  totalPairs: number
  answers: HumanAnswer[]
  answerSeal: string
}

export type ArmId = "A" | "B" | "C" | "D"
export type PredictionChoice = "a" | "b" | "abstain"

export type ArmUsage = {
  input: number
  hits: number
  output: number
  highCny: number
}

export type ArmPrediction = {
  arm: ArmId
  pairId: string
  swapped: boolean
  rawChoice: "left" | "right" | "abstain" | null
  canonicalChoice: PredictionChoice | null
  confidence?: "high" | "medium" | "low"
  rationale: string
  citedEvidence: string[]
  error: string | null
  model: string
  reportedModel: string | null
  ms: number
  usage: ArmUsage | null
}

export type SealedPredictions = {
  schema: 1
  holdoutDigest: string
  profileDigest: string
  seed: number
  model: string
  sealedAt: number
  arms: ArmId[]
  predictions: ArmPrediction[]
  predictionSeal: string
}

export type SnapshotWork = {
  id: number
  name: string
  hash: string
  colors: string[]
  note?: string
  medium?: string
  caption?: string
}

export type M34ProfileSnapshot = {
  schema: 1
  source: "desktop-personal" | "curated-browser"
  exportedAt: number
  project: string
  works: SnapshotWork[]
  confirmedTaste: Array<{
    topic: string
    medium: string
    axis: string
    label: string
    direction: "prefer" | "avoid" | "note"
    text: string
    project: string
    supportCount: number
    conflictCount: number
  }>
  rejectedTaste: Array<{ topic: string; text: string }>
  calibrationTradeoffs: Array<{
    roundId: string
    project: string
    key: string
    title: string
    note?: string
    supportCount: number
    againstCount: number
  }>
  relativeOrderings: Array<{
    medium: string
    axis: string
    preferredLabel: string
    otherLabel: string
    count: number
  }>
  neutralSummary: {
    bothCount: number
    neitherCount: number
    skipCount: number
    formalRoundCount: number
    ignoredEngineeringRounds: number
  }
  stats: {
    totalWorks: number
    validObservations: number
  }
  likedWorkHashes?: string[]
  observedFeatureProfile?: Array<{
    medium: string
    axis: string
    label: string
    count: number
    applicable: number
  }>
  calibrationExplicitVotes?: Array<{
    key: string
    medium: string
    axis: string
    preferredLabel: string
    otherLabel: string
    wins: number
    losses: number
    rounds: number
  }>
}

export type ShuffledHoldoutPair = {
  pair: HoldoutPair
  order: number
  swapped: boolean
  left: HoldoutItem
  right: HoldoutItem
}

export function canonicalJson(value: unknown): string {
  if (value === null) return "null"
  if (typeof value === "boolean") return value ? "true" : "false"
  if (typeof value === "number") return Number.isFinite(value) ? JSON.stringify(value) : "null"
  if (typeof value === "string") return JSON.stringify(value)
  if (Array.isArray(value)) {
    return "[" + value.map((v) => canonicalJson(v === undefined ? null : v)).join(",") + "]"
  }
  if (typeof value === "object") {
    const obj = value as Record<string, unknown>
    const keys = Object.keys(obj)
      .filter((k) => obj[k] !== undefined)
      .sort()
    return "{" + keys.map((k) => JSON.stringify(k) + ":" + canonicalJson(obj[k])).join(",") + "}"
  }
  return "null"
}

export async function sha256Hex(text: string): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("")
}

export function computeHoldoutDigest(manifest: HoldoutManifest): Promise<string> {
  return sha256Hex(canonicalJson(manifest))
}

export function computeProfileDigest(snapshot: M34ProfileSnapshot): Promise<string> {
  return sha256Hex(canonicalJson(snapshot))
}

export async function sealAnswers(
  holdoutDigest: string,
  seed: number,
  answers: HumanAnswer[],
  sealedAt = Math.floor(Date.now() / 1000),
): Promise<SealedAnswers> {
  const ordered = [...answers].sort((a, b) => a.order - b.order || a.pairId.localeCompare(b.pairId))
  const body = {
    schema: 1 as const,
    holdoutDigest,
    seed,
    sealedAt,
    totalPairs: ordered.length,
    answers: ordered,
  }
  const answerSeal = await sha256Hex(canonicalJson(body))
  return { ...body, answerSeal }
}

export async function verifyAnswerSeal(
  sealed: SealedAnswers,
): Promise<{ ok: boolean; reason?: string }> {
  if (sealed.schema !== 1 || !Array.isArray(sealed.answers)) {
    return { ok: false, reason: "答案封存格式无效" }
  }
  if (sealed.totalPairs !== sealed.answers.length) {
    return { ok: false, reason: "答案数量与封存声明不一致" }
  }
  const { answerSeal, ...body } = sealed
  const expected = await sha256Hex(canonicalJson(body))
  if (expected !== answerSeal) {
    return { ok: false, reason: "答案封存 SHA-256 校验未通过，记录可能被改动" }
  }
  return { ok: true }
}

export async function sealPredictions(
  holdoutDigest: string,
  profileDigest: string,
  seed: number,
  model: string,
  arms: ArmId[],
  predictions: ArmPrediction[],
  sealedAt = Math.floor(Date.now() / 1000),
): Promise<SealedPredictions> {
  const ordered = [...predictions].sort(
    (a, b) => a.arm.localeCompare(b.arm) || a.pairId.localeCompare(b.pairId),
  )
  const body = {
    schema: 1 as const,
    holdoutDigest,
    profileDigest,
    seed,
    model,
    sealedAt,
    arms: [...arms],
    predictions: ordered,
  }
  const predictionSeal = await sha256Hex(canonicalJson(body))
  return { ...body, predictionSeal }
}

export async function verifyPredictionSeal(
  sealed: SealedPredictions,
): Promise<{ ok: boolean; reason?: string }> {
  if (sealed.schema !== 1 || !Array.isArray(sealed.predictions) || !Array.isArray(sealed.arms)) {
    return { ok: false, reason: "预测封存格式无效" }
  }
  const { predictionSeal, ...body } = sealed
  const expected = await sha256Hex(canonicalJson(body))
  if (expected !== predictionSeal) {
    return { ok: false, reason: "预测封存 SHA-256 校验未通过，结果可能被改动" }
  }
  return { ok: true }
}

function mulberry32(seed: number) {
  let a = seed >>> 0
  return () => {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export function seededShufflePairs(manifest: HoldoutManifest, seed: number): ShuffledHoldoutPair[] {
  const rng = mulberry32(seed)
  const copy = [...manifest.pairs]
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1))
    ;[copy[i], copy[j]] = [copy[j], copy[i]]
  }
  return copy.map((pair, order) => {
    const swapped = rng() < 0.5
    return {
      pair,
      order,
      swapped,
      left: swapped ? pair.b : pair.a,
      right: swapped ? pair.a : pair.b,
    }
  })
}

export function toCanonicalHumanChoice(
  choice: HumanPresentedChoice,
  swapped: boolean,
): CanonicalHumanChoice {
  if (choice === "both" || choice === "neither" || choice === "skip") return choice
  if (choice === "left") return swapped ? "b" : "a"
  if (choice === "right") return swapped ? "a" : "b"
  if (choice === "left_only") return swapped ? "b_only" : "a_only"
  return swapped ? "a_only" : "b_only"
}

export function toCanonicalPredictionChoice(
  raw: "left" | "right" | "abstain",
  swapped: boolean,
): PredictionChoice {
  if (raw === "abstain") return "abstain"
  return raw === "left" ? (swapped ? "b" : "a") : swapped ? "a" : "b"
}

export function buildProfileSnapshot(
  source: "desktop-personal" | "curated-browser",
  works: Array<Artwork & { note?: string }>,
  history: Source[],
  saved: Saved[],
  rounds: Round[],
  project = "",
): M34ProfileSnapshot {
  const pool = discover(works, history)
  const latestByWork = new Map<number, (typeof pool.sources extends Map<number, infer V> ? V : never)>()
  for (const ev of pool.sources.values()) {
    if (!ev.archived && (!latestByWork.has(ev.workId) || latestByWork.get(ev.workId)!.id < ev.id)) {
      latestByWork.set(ev.workId, ev)
    }
  }

  const seenHashes = new Set<string>()
  const snapshotWorks: SnapshotWork[] = []
  for (const w of works) {
    if (!w.hash || seenHashes.has(w.hash)) continue
    seenHashes.add(w.hash)
    const ev = latestByWork.get(w.id)
    const mediumTag = ev?.fields.medium.status === "seen" ? ev.fields.medium.tags[0] : undefined
    snapshotWorks.push({
      id: w.id,
      name: w.name,
      hash: w.hash,
      colors: w.colors,
      ...(w.note ? { note: w.note } : {}),
      ...(mediumTag ? { medium: mediumTag } : {}),
      ...(ev ? { caption: caption(ev.fields) } : {}),
    })
  }

  const confirmedTaste: M34ProfileSnapshot["confirmedTaste"] = []
  const rejectedTaste: M34ProfileSnapshot["rejectedTaste"] = []
  for (const s of saved) {
    if (s.value.project && s.value.project !== project) continue
    const info = describe(s.topic)
    if (info.axis === "mood" || info.axis === "medium") continue
    if (s.value.state === "confirmed") {
      confirmedTaste.push({
        topic: s.topic,
        medium: info.medium,
        axis: names[info.axis],
        label: info.label,
        direction: effective(s.topic, s.value, project),
        text: s.value.text,
        project: s.value.project,
        supportCount: s.value.basis.support.length,
        conflictCount: s.value.basis.conflicts.length,
      })
    } else if (s.value.state === "rejected") {
      rejectedTaste.push({ topic: s.topic, text: s.value.text })
    }
  }

  const personal = rounds.filter((r) => !isEngineeringRound(r))
  const ignoredEngineeringRounds = rounds.length - personal.length
  const formalRounds = personal.filter(r => !r.project || r.project === project)

  const calibrationTradeoffs: M34ProfileSnapshot["calibrationTradeoffs"] = []
  const relAgg = new Map<
    string,
    { medium: string; axis: string; preferredLabel: string; otherLabel: string; count: number }
  >()
  const explicitAgg = new Map<
    string,
    {
      mediumTag: string
      axis: Feature
      tagA: string
      tagB: string
      counts: Record<string, number>
      rounds: Set<string>
    }
  >()
  const likedSet = new Set<string>()
  let bothCount = 0
  let neitherCount = 0
  let skipCount = 0

  for (const r of formalRounds) {
    const confirmedKeys = new Set(
      r.decisions.filter((d) => d.state === "confirmed").map((d) => d.key),
    )
    for (const f of findings(r)) {
      if (!confirmedKeys.has(f.key)) continue
      const dec = r.decisions.find((d) => d.key === f.key && d.state === "confirmed")
      calibrationTradeoffs.push({
        roundId: r.id,
        project: r.project,
        key: f.key,
        title: f.title,
        ...(dec?.note ? { note: dec.note } : {}),
        supportCount: f.support.length,
        againstCount: f.against.length,
      })
    }
    for (const rel of relativeOrderings(r)) {
      const prev = relAgg.get(rel.key)
      if (prev) prev.count += rel.votes.length
      else {
        relAgg.set(rel.key, {
          medium: rel.medium,
          axis: names[rel.axis],
          preferredLabel: rel.preferredLabel,
          otherLabel: rel.otherLabel,
          count: rel.votes.length,
        })
      }
    }
    for (const v of active(r)) {
      if (v.choice === "left" || v.choice === "right") {
        likedSet.add(v[v.choice].hash)
        const tKey = target(v)
        const [mediumTag, , tagA, tagB] = tKey.split("/")
        let entry = explicitAgg.get(tKey)
        if (!entry) {
          entry = {
            mediumTag,
            axis: v.axis,
            tagA,
            tagB,
            counts: { [tagA]: 0, [tagB]: 0 },
            rounds: new Set(),
          }
          explicitAgg.set(tKey, entry)
        }
        const winTag = v[v.choice].tag
        entry.counts[winTag] = (entry.counts[winTag] ?? 0) + 1
        entry.rounds.add(r.id)
      } else if (v.choice === "both") {
        likedSet.add(v.left.hash)
        likedSet.add(v.right.hash)
        bothCount++
      } else if (v.choice === "neither") neitherCount++
      else if (v.choice === "skip") skipCount++
    }
  }

  const calibrationExplicitVotes = [...explicitAgg.entries()]
    .map(([tKey, e]) => {
      const cA = e.counts[e.tagA] ?? 0
      const cB = e.counts[e.tagB] ?? 0
      const pickA = cA >= cB
      const preferredTag = pickA ? e.tagA : e.tagB
      const otherTag = pickA ? e.tagB : e.tagA
      const prefDesc = describe([e.mediumTag, e.axis, preferredTag].join("/"))
      const otherDesc = describe([e.mediumTag, e.axis, otherTag].join("/"))
      return {
        key: `${tKey}/${preferredTag}`,
        medium: prefDesc.medium,
        axis: names[e.axis],
        preferredLabel: prefDesc.label,
        otherLabel: otherDesc.label,
        wins: pickA ? cA : cB,
        losses: pickA ? cB : cA,
        rounds: e.rounds.size,
      }
    })
    .filter(e => e.wins !== e.losses)
    .sort((a, b) => b.wins + b.losses - (a.wins + a.losses) || b.wins - a.wins || a.key.localeCompare(b.key))

  const profileHashes =
    source === "curated-browser" ? likedSet : seenHashes
  const byMedium = new Map<string, Array<(typeof pool.sources extends Map<number, infer V> ? V : never)>>()
  for (const ev of latestByWork.values()) {
    if (!profileHashes.has(ev.hash)) continue
    const m = ev.fields.medium
    if (m.status !== "seen" || !m.tags[0] || m.tags[0] === "other") continue
    const list = byMedium.get(m.tags[0]) ?? []
    list.push(ev)
    byMedium.set(m.tags[0], list)
  }

  const observedFeatureProfile: NonNullable<M34ProfileSnapshot["observedFeatureProfile"]> = []
  const obsAxes = dimensions.filter((k) => k !== "medium" && k !== "mood")
  for (const [mediumTag, evList] of [...byMedium.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    const mediumItems: NonNullable<M34ProfileSnapshot["observedFeatureProfile"]> = []
    for (const axis of obsAxes) {
      const applicableList = evList.filter((ev) => ev.fields[axis].status === "seen")
      if (!applicableList.length) continue
      const counts = new Map<string, number>()
      for (const ev of applicableList) {
        for (const tag of ev.fields[axis].tags) {
          counts.set(tag, (counts.get(tag) ?? 0) + 1)
        }
      }
      for (const [tag, count] of counts.entries()) {
        const info = describe([mediumTag, axis, tag].join("/"))
        if (!info.label) continue
        mediumItems.push({
          medium: info.medium,
          axis: names[axis],
          label: info.label,
          count,
          applicable: applicableList.length,
        })
      }
    }
    mediumItems.sort((a, b) => b.count - a.count || a.axis.localeCompare(b.axis) || a.label.localeCompare(b.label))
    observedFeatureProfile.push(...mediumItems.slice(0, 10))
  }

  return {
    schema: 1,
    source,
    exportedAt: Math.floor(Date.now() / 1000),
    project,
    works: snapshotWorks,
    confirmedTaste,
    rejectedTaste,
    calibrationTradeoffs,
    relativeOrderings: [...relAgg.values()],
    neutralSummary: {
      bothCount,
      neitherCount,
      skipCount,
      formalRoundCount: formalRounds.length,
      ignoredEngineeringRounds,
    },
    stats: {
      totalWorks: pool.total,
      validObservations: pool.valid,
    },
    likedWorkHashes: [...likedSet],
    observedFeatureProfile,
    calibrationExplicitVotes,
  }
}

export function hammingDistanceHex64(a: string, b: string): number {
  if (a.length !== 16 || b.length !== 16) {
    throw new Error("dHash 必须为 16 位十六进制字符串")
  }
  let dist = 0
  for (let i = 0; i < 16; i += 4) {
    let x = parseInt(a.slice(i, i + 4), 16) ^ parseInt(b.slice(i, i + 4), 16)
    while (x) {
      x &= x - 1
      dist++
    }
  }
  return dist
}

export type ForbiddenExact = { pool: string; sample: string; sha256: string }
export type ForbiddenDHash = { pool: string; sample: string; dhash: string }

export type LeakageReport = {
  ok: boolean
  checkedItems: number
  maxHamming: number
  exactViolations: Array<{ pairId: string; file: string; sha256: string; matchedPool: string; matchedSample: string }>
  intraHashDuplicates: Array<{ sha256: string; files: string[] }>
  nearDuplicateViolations: Array<{
    pairId: string
    file: string
    matchedPool: string
    matchedSample: string
    distance: number
  }>
  intraNearDuplicates: Array<{ fileA: string; fileB: string; distance: number }>
}

export function checkLeakage(params: {
  manifest: HoldoutManifest
  forbiddenExact: ForbiddenExact[]
  forbiddenDHashes: ForbiddenDHash[]
  holdoutDHashes: Record<string, string>
  maxHamming?: number
}): LeakageReport {
  const { manifest, forbiddenExact, forbiddenDHashes, holdoutDHashes, maxHamming = 8 } = params
  const exactMap = new Map<string, ForbiddenExact[]>()
  for (const row of forbiddenExact) {
    const list = exactMap.get(row.sha256) ?? []
    list.push(row)
    exactMap.set(row.sha256, list)
  }

  const exactViolations: LeakageReport["exactViolations"] = []
  const intraSeen = new Map<string, string[]>()
  const nearDuplicateViolations: LeakageReport["nearDuplicateViolations"] = []
  const intraNearDuplicates: LeakageReport["intraNearDuplicates"] = []

  const allItems: Array<{ pairId: string; item: HoldoutItem; dhash?: string }> = []
  for (const pair of manifest.pairs) {
    for (const item of [pair.a, pair.b]) {
      const files = intraSeen.get(item.sha256) ?? []
      files.push(`${pair.id}:${item.file}`)
      intraSeen.set(item.sha256, files)

      const hits = exactMap.get(item.sha256) ?? []
      for (const hit of hits) {
        exactViolations.push({
          pairId: pair.id,
          file: item.file,
          sha256: item.sha256,
          matchedPool: hit.pool,
          matchedSample: hit.sample,
        })
      }

      const dhash = holdoutDHashes[item.sha256] ?? holdoutDHashes[item.file]
      if (dhash) {
        for (const f of forbiddenDHashes) {
          const distance = hammingDistanceHex64(dhash, f.dhash)
          if (distance <= maxHamming) {
            nearDuplicateViolations.push({
              pairId: pair.id,
              file: item.file,
              matchedPool: f.pool,
              matchedSample: f.sample,
              distance,
            })
          }
        }
      }
      allItems.push({ pairId: pair.id, item, dhash })
    }
  }

  const intraHashDuplicates = [...intraSeen.entries()]
    .filter(([, files]) => files.length > 1)
    .map(([sha256, files]) => ({ sha256, files }))

  for (let i = 0; i < allItems.length; i++) {
    for (let j = i + 1; j < allItems.length; j++) {
      const x = allItems[i]
      const y = allItems[j]
      if (!x.dhash || !y.dhash || x.item.sha256 === y.item.sha256) continue
      const distance = hammingDistanceHex64(x.dhash, y.dhash)
      if (distance <= maxHamming) {
        intraNearDuplicates.push({
          fileA: `${x.pairId}:${x.item.file}`,
          fileB: `${y.pairId}:${y.item.file}`,
          distance,
        })
      }
    }
  }

  const ok =
    exactViolations.length === 0 &&
    intraHashDuplicates.length === 0 &&
    nearDuplicateViolations.length === 0 &&
    intraNearDuplicates.length === 0

  return {
    ok,
    checkedItems: allItems.length,
    maxHamming,
    exactViolations,
    intraHashDuplicates,
    nearDuplicateViolations,
    intraNearDuplicates,
  }
}

export function buildArmPrompt(
  arm: ArmId,
  meta: { pairId: string; medium: string; project?: string },
  snapshot: M34ProfileSnapshot | null,
): string {
  const base = [
    "你正在参与 TasteOS M3.4 留出审美偏好预测盲测。",
    `对比任务：组号 ${meta.pairId}，载体方向「${meta.medium}」${meta.project ? `，适用项目「${meta.project}」` : ""}。`,
    "你会同时看到两张未见作品：第 1 张为左图（image-left），第 2 张为右图（image-right）。",
    "请预测该用户更可能明确选择喜欢哪一张。若缺乏足够依据或两张几乎同样契合/同样不契合，请输出 \"abstain\"（弃答）。",
    "严格输出合法 JSON 对象，字段固定且不得包含额外文本：",
    '{"choice":"left"|"right"|"abstain","confidence":"high"|"medium"|"low","rationale":"不超过120字的判断理由","citedEvidence":["引用的画面或档案依据"]}',
  ].join("\n")

  if (arm === "A") {
    return base + "\n\n【实验组 A】仅基于上述两张作品本身的视觉质量与设计水准做通用审美判断。"
  }

  if (!snapshot) {
    throw new Error(`实验组 ${arm} 需要提供用户档案快照`)
  }

  if (arm === "B") {
    const likedSet = new Set(snapshot.likedWorkHashes ?? [])
    const targetWorks =
      snapshot.source === "curated-browser"
        ? snapshot.works.filter((w) => likedSet.has(w.hash))
        : snapshot.works
    const sampleLines = targetWorks.slice(0, 60).map((w, idx) => {
      const palette = w.colors.slice(0, 3).join(",")
      const name = snapshot.source === "desktop-personal" ? "本地收藏" : w.name
      return `${idx + 1}. ${name}${palette ? ` [色板:${palette}]` : ""}`
    })
    const labelText =
      snapshot.source === "curated-browser"
        ? `用户明确选择喜欢的 ${targetWorks.length} 件作品（脱敏记录与采样主色，不含结构化分析）`
        : `用户共收藏 ${snapshot.works.length} 件作品（脱敏收藏记录与采样主色，不含结构化分析）`
    return [
      base,
      "",
      `【实验组 B · 原始收藏参考】${labelText}：`,
      sampleLines.length ? sampleLines.join("\n") : "（暂无收藏记录）",
    ].join("\n")
  }

  const tasteLines = snapshot.confirmedTaste.filter(t => t.direction !== "note" && (!t.project || t.project === meta.project)).map((t) => {
    const dirLabel = t.direction === "prefer" ? "喜欢" : t.direction === "avoid" ? "回避" : "自定义说明"
    const scope = t.project ? `项目「${t.project}」` : "不限项目"
    return `- [${dirLabel} · ${t.medium} · ${scope}] ${t.text}（支持 ${t.supportCount} / 冲突 ${t.conflictCount}）`
  })
  const rejectedLines = snapshot.rejectedTaste.map((r) => `- 已拒绝推断：${r.text}`)
  const obsLines = (snapshot.observedFeatureProfile ?? []).map(
    (o) => `- ${o.medium} · ${o.axis}「${o.label}」（${o.count} / ${o.applicable} 件）`,
  )

  const armC = [
    base,
    "",
    `【实验组 C · 结构化品味档案】基于 ${snapshot.stats.totalWorks} 件作品（${snapshot.stats.validObservations} 份有效九维观察）整理的用户确认判断：`,
    tasteLines.length ? tasteLines.join("\n") : "（用户尚未确认任何收藏共性）",
    ...(rejectedLines.length ? ["", "用户明确拒绝的推断（切勿误当成偏好）：", ...rejectedLines] : []),
    ...(obsLines.length
      ? [
          "",
          "收藏作品的结构化九维特征观察（未逐条确认，权重低于上方本人确认判断，不含情绪）：",
          ...obsLines,
        ]
      : []),
  ].join("\n")

  if (arm === "C") return armC

  const tradeoffLines = snapshot.calibrationTradeoffs.filter(c => !c.note && (!c.project || c.project === meta.project)).map(
    (c) =>
      `- ${c.title}${c.project ? ` [项目:${c.project}]` : ""}（支持 ${c.supportCount} / 反例 ${c.againstCount}）`,
  )
  const explicitLines = (snapshot.calibrationExplicitVotes ?? []).map(
    (e) =>
      `- ${e.medium} · ${e.axis}：「${e.preferredLabel}」胜出「${e.otherLabel}」（${e.wins} 胜 / ${e.losses} 负 · 共 ${e.rounds} 轮）`,
  )
  const relLines = snapshot.relativeOrderings.map(
    (r) => `- ${r.medium} · ${r.axis}：相对更好「${r.preferredLabel}」胜过「${r.otherLabel}」（${r.count} 次，仅代表相对排序）`,
  )

  return [
    armC,
    "",
    "【实验组 D · 补充主动校准反馈】",
    "一、用户明确确认的成对比较取舍：",
    tradeoffLines.length ? tradeoffLines.join("\n") : "（暂无已确认的校准比较取舍）",
    ...(explicitLines.length
      ? [
          "",
          "二、跨轮次明确「更喜欢」的成对投票汇总（未达单轮确认门槛或待复核，仅作校准参考证据，严格区别于「仅相对更好」）：",
          ...explicitLines,
        ]
      : []),
    ...(relLines.length
      ? [
          "",
          "三、相对排序参照（警告：「仅相对更好」不得直接当作用户绝对喜欢或愿意收藏）：",
          ...relLines,
        ]
      : []),
    "",
    `四、校准边界约束：正式轮次中共有都喜欢 ${snapshot.neutralSummary.bothCount} 组、都不喜欢 ${snapshot.neutralSummary.neitherCount} 组、跳过 ${snapshot.neutralSummary.skipCount} 组；请注意「都不喜欢」不可简单归因于单一视觉特征。`,
  ].join("\n")
}

export function wilsonCI(hits: number, total: number): [number, number] {
  if (total <= 0) return [0, 0]
  const z = 1.959963984540054
  const p = hits / total
  const z2 = z * z
  const denom = 1 + z2 / total
  const center = (p + z2 / (2 * total)) / denom
  const margin = (z * Math.sqrt((p * (1 - p) + z2 / (4 * total)) / total)) / denom
  return [
    Math.max(0, Math.round((center - margin) * 10000) / 10000),
    Math.min(1, Math.round((center + margin) * 10000) / 10000),
  ]
}

function logFactorial(n: number): number {
  let sum = 0
  for (let i = 2; i <= n; i++) sum += Math.log(i)
  return sum
}

export function mcnemarExactP(improved: number, regressed: number): number {
  const n = improved + regressed
  if (n <= 0) return 1
  const k = Math.min(improved, regressed)
  const lnHalfPowN = -n * Math.LN2
  const lnFactN = logFactorial(n)
  let tail = 0
  for (let i = 0; i <= k; i++) {
    const lnTerm = lnFactN - logFactorial(i) - logFactorial(n - i) + lnHalfPowN
    tail += Math.exp(lnTerm)
  }
  return Math.min(1, Math.round(2 * tail * 1000000) / 1000000)
}

export type ArmMetrics = {
  arm: ArmId
  explicitTotal: number
  explicitAnswered: number
  explicitHits: number
  accuracyAllExplicit: number
  wilsonAllExplicit: [number, number]
  accuracyAnswered: number
  wilsonAnswered: [number, number]
  coverage: number
  abstainCount: number
  errorCount: number
  relativeOnlyTotal: number
  relativeOnlyAnswered: number
  relativeOnlyHits: number
  relativeOnlyAccuracy: number
  totalInputTokens: number
  totalHitTokens: number
  totalOutputTokens: number
  totalHighCny: number
  reportedModels: string[]
}

export type CaseSnapshot = {
  pairId: string
  medium: string
  humanChoice: "a" | "b"
  baseChoice: PredictionChoice | null
  baseRationale: string
  targetChoice: PredictionChoice | null
  targetRationale: string
}

export type ArmComparison = {
  label: string
  baseArm: ArmId
  targetArm: ArmId
  explicitTotal: number
  improved: number
  regressed: number
  bothRight: number
  bothWrong: number
  deltaHits: number
  deltaAccuracy: number
  mcnemarP: number
  regressionCases: CaseSnapshot[]
  improvedCases: CaseSnapshot[]
}

export type HoldoutReport = {
  holdoutDigest: string
  profileDigest: string
  answerSeal: string
  predictionSeal: string
  seed: number
  totalPairs: number
  humanBreakdown: {
    explicit: number
    relativeOnly: number
    both: number
    neither: number
    skip: number
  }
  arms: ArmMetrics[]
  comparisons: ArmComparison[]
  disclaimer: string
}

export async function evaluateHoldout(
  manifest: HoldoutManifest,
  sealedAnswers: SealedAnswers,
  sealedPredictions: SealedPredictions,
): Promise<HoldoutReport> {
  const holdoutDigest = await computeHoldoutDigest(manifest)
  if (sealedAnswers.holdoutDigest !== holdoutDigest) {
    throw new Error("人类答案集与当前留出集摘要不匹配，拒绝揭示评测结果")
  }
  if (sealedPredictions.holdoutDigest !== holdoutDigest) {
    throw new Error("模型预测集与当前留出集摘要不匹配，拒绝揭示评测结果")
  }
  const ansVerify = await verifyAnswerSeal(sealedAnswers)
  if (!ansVerify.ok) throw new Error(ansVerify.reason)
  const predVerify = await verifyPredictionSeal(sealedPredictions)
  if (!predVerify.ok) throw new Error(predVerify.reason)

  const pairMap = new Map(manifest.pairs.map((p) => [p.id, p]))
  const answerMap = new Map(sealedAnswers.answers.map((a) => [a.pairId, a]))
  if (!pairMap.size || pairMap.size !== manifest.pairs.length || answerMap.size !== pairMap.size || answerMap.size !== sealedAnswers.answers.length) {
    throw new Error("题目或答案重复、缺失")
  }
  for (const a of sealedAnswers.answers) {
    if (!pairMap.has(a.pairId) || typeof a.swapped !== "boolean" ||
        !["left", "right", "left_only", "right_only", "both", "neither", "skip"].includes(a.presentedChoice) ||
        a.canonicalChoice !== toCanonicalHumanChoice(a.presentedChoice, a.swapped)) {
      throw new Error("答案题号或左右映射无效")
    }
  }

  const humanBreakdown = { explicit: 0, relativeOnly: 0, both: 0, neither: 0, skip: 0 }
  for (const pair of manifest.pairs) {
    const ans = answerMap.get(pair.id)
    if (!ans) {
      humanBreakdown.skip++
      continue
    }
    if (ans.canonicalChoice === "a" || ans.canonicalChoice === "b") humanBreakdown.explicit++
    else if (ans.canonicalChoice === "a_only" || ans.canonicalChoice === "b_only")
      humanBreakdown.relativeOnly++
    else if (ans.canonicalChoice === "both") humanBreakdown.both++
    else if (ans.canonicalChoice === "neither") humanBreakdown.neither++
    else humanBreakdown.skip++
  }

  const predByArm = new Map<ArmId, Map<string, ArmPrediction>>()
  for (const arm of sealedPredictions.arms) {
    if (predByArm.has(arm) || !["A", "B", "C", "D"].includes(arm)) throw new Error("实验组重复或无效")
    predByArm.set(arm, new Map())
  }
  if (!predByArm.size || sealedPredictions.predictions.length !== predByArm.size * pairMap.size) throw new Error("预测数量不完整")
  for (const p of sealedPredictions.predictions) {
    const group = predByArm.get(p.arm)
    if (!group || !pairMap.has(p.pairId) || group.has(p.pairId)) throw new Error("预测题号或实验组重复、无效")
    if (typeof p.swapped !== "boolean" || (p.error
      ? p.rawChoice !== null || p.canonicalChoice !== null
      : !p.rawChoice || !["left","right","abstain"].includes(p.rawChoice) || p.canonicalChoice !== toCanonicalPredictionChoice(p.rawChoice, p.swapped))) {
      throw new Error("预测左右映射或失败记录无效")
    }
    group.set(p.pairId, p)
  }

  const arms: ArmMetrics[] = sealedPredictions.arms.map((arm) => {
    const pMap = predByArm.get(arm)!
    let explicitAnswered = 0
    let explicitHits = 0
    let abstainCount = 0
    let errorCount = 0
    let relativeOnlyAnswered = 0
    let relativeOnlyHits = 0
    let totalInputTokens = 0
    let totalHitTokens = 0
    let totalOutputTokens = 0
    let totalHighCny = 0
    const models = new Set<string>()

    for (const pair of manifest.pairs) {
      const ans = answerMap.get(pair.id)
      const pred = pMap.get(pair.id)
      if (pred?.usage) {
        totalInputTokens += pred.usage.input
        totalHitTokens += pred.usage.hits
        totalOutputTokens += pred.usage.output
        totalHighCny += pred.usage.highCny
      }
      if (pred?.reportedModel) models.add(pred.reportedModel)

      const c = ans?.canonicalChoice
      if (c === "a" || c === "b") {
        if (!pred || pred.error !== null || pred.canonicalChoice === null) {
          errorCount++
        } else if (pred.canonicalChoice === "abstain") {
          abstainCount++
        } else {
          explicitAnswered++
          if (pred.canonicalChoice === c) explicitHits++
        }
      } else if (c === "a_only" || c === "b_only") {
        if (pred && pred.error === null && pred.canonicalChoice && pred.canonicalChoice !== "abstain") {
          relativeOnlyAnswered++
          const relTarget = c === "a_only" ? "a" : "b"
          if (pred.canonicalChoice === relTarget) relativeOnlyHits++
        }
      }
    }

    const explicitTotal = humanBreakdown.explicit
    const accuracyAllExplicit = explicitTotal ? Math.round((explicitHits / explicitTotal) * 10000) / 10000 : 0
    const accuracyAnswered = explicitAnswered
      ? Math.round((explicitHits / explicitAnswered) * 10000) / 10000
      : 0
    const coverage = explicitTotal ? Math.round((explicitAnswered / explicitTotal) * 10000) / 10000 : 0
    const relativeOnlyAccuracy = humanBreakdown.relativeOnly
      ? Math.round((relativeOnlyHits / humanBreakdown.relativeOnly) * 10000) / 10000
      : 0

    return {
      arm,
      explicitTotal,
      explicitAnswered,
      explicitHits,
      accuracyAllExplicit,
      wilsonAllExplicit: wilsonCI(explicitHits, explicitTotal),
      accuracyAnswered,
      wilsonAnswered: wilsonCI(explicitHits, explicitAnswered),
      coverage,
      abstainCount,
      errorCount,
      relativeOnlyTotal: humanBreakdown.relativeOnly,
      relativeOnlyAnswered,
      relativeOnlyHits,
      relativeOnlyAccuracy,
      totalInputTokens,
      totalHitTokens,
      totalOutputTokens,
      totalHighCny: Math.round(totalHighCny * 1000000) / 1000000,
      reportedModels: [...models],
    }
  })

  const comparePairs: Array<[ArmId, ArmId, string]> = [
    ["B", "C", "C vs B（结构化品味档案增益）"],
    ["C", "D", "D vs C（叠加校准反馈增益）"],
    ["A", "D", "D vs A（完整档案+校准相对仅看图）"],
  ]

  const comparisons: ArmComparison[] = []
  for (const [baseArm, targetArm, label] of comparePairs) {
    const baseMap = predByArm.get(baseArm)
    const targetMap = predByArm.get(targetArm)
    if (!baseMap || !targetMap) continue

    let improved = 0
    let regressed = 0
    let bothRight = 0
    let bothWrong = 0
    const regressionCases: CaseSnapshot[] = []
    const improvedCases: CaseSnapshot[] = []

    for (const pair of manifest.pairs) {
      const ans = answerMap.get(pair.id)
      if (!ans || (ans.canonicalChoice !== "a" && ans.canonicalChoice !== "b")) continue
      const humanChoice = ans.canonicalChoice
      const bp = baseMap.get(pair.id)
      const tp = targetMap.get(pair.id)
      const bHit = !!bp && bp.error === null && bp.canonicalChoice === humanChoice
      const tHit = !!tp && tp.error === null && tp.canonicalChoice === humanChoice

      const snap: CaseSnapshot = {
        pairId: pair.id,
        medium: pairMap.get(pair.id)?.medium ?? "",
        humanChoice,
        baseChoice: bp?.error === null ? bp.canonicalChoice : null,
        baseRationale: bp?.error ? `失败：${bp.error}` : (bp?.rationale ?? "无记录"),
        targetChoice: tp?.error === null ? tp.canonicalChoice : null,
        targetRationale: tp?.error ? `失败：${tp.error}` : (tp?.rationale ?? "无记录"),
      }

      if (!bHit && tHit) {
        improved++
        improvedCases.push(snap)
      } else if (bHit && !tHit) {
        regressed++
        regressionCases.push(snap)
      } else if (bHit && tHit) {
        bothRight++
      } else {
        bothWrong++
      }
    }

    const explicitTotal = humanBreakdown.explicit
    const deltaHits = improved - regressed
    comparisons.push({
      label,
      baseArm,
      targetArm,
      explicitTotal,
      improved,
      regressed,
      bothRight,
      bothWrong,
      deltaHits,
      deltaAccuracy: explicitTotal ? Math.round((deltaHits / explicitTotal) * 10000) / 10000 : 0,
      mcnemarP: mcnemarExactP(improved, regressed),
      regressionCases,
      improvedCases,
    })
  }

  return {
    holdoutDigest,
    profileDigest: sealedPredictions.profileDigest,
    answerSeal: sealedAnswers.answerSeal,
    predictionSeal: sealedPredictions.predictionSeal,
    seed: sealedAnswers.seed,
    totalPairs: manifest.pairs.length,
    humanBreakdown,
    arms,
    comparisons,
    disclaimer:
      "单人留出实验结果仅代表该测试用户在当前样本下的表现，随机二选一 50% 基线仅适用于明确二选一；「仅相对更好」、双喜欢、双拒绝与跳过均已单列展示。",
  }
}
