import taxonomy from "./taxonomy.json" with { type: "json" }
import type { Feature } from "./observations.ts"
import type { Artwork, Saved, Source } from "./taste.ts"
import { effective } from "./taste.ts"
import { findings, isEngineeringRound, type Round } from "./refine.ts"

export type StyleCardKind = "creator" | "form" | "intersection" | "taste-cluster"
export type StyleCardConfidence = "low" | "medium" | "high"
export type StyleCardStatus = "draft" | "active" | "archived"

export const STYLE_CARD_KINDS: Record<StyleCardKind, string> = {
  creator: "创作者卡",
  form: "形式卡",
  intersection: "交叉卡",
  "taste-cluster": "品味簇卡",
}

export const STYLE_CARD_CONFIDENCE: Record<StyleCardConfidence, string> = {
  low: "low · 低（证据有限）",
  medium: "medium · 中",
  high: "high · 高",
}

export const STYLE_CARD_STATUS: Record<StyleCardStatus, string> = {
  draft: "草稿",
  active: "启用",
  archived: "归档",
}

export type StyleCardEvidence = {
  total: number
  analyzed: number
  hasOriginals?: boolean
  note?: string
  extra?: Record<string, string>
}

export type StyleCardMeta = {
  id: string
  title: string
  kind: StyleCardKind
  creators: string[]
  forms: string[]
  sources: string[]
  evidence: StyleCardEvidence
  confidence: StyleCardConfidence
  status: StyleCardStatus
  updated: string
  medium?: string
  palette?: string[]
  preferTags?: string[]
  avoidTags?: string[]
  avoidRules?: string[]
}

export type StyleCardRecord = {
  meta: StyleCardMeta
  body: string
  fieldOrder: string[]
  unknownFields: Record<string, string>
  sourceFile?: string
  importedAt?: number
  confidenceAdjusted?: boolean
}

export type StyleCardDiffField = {
  field: string
  label: string
  before: string
  after: string
}

export type StyleCardDiff = {
  same: boolean
  fields: StyleCardDiffField[]
  unknownChanged: { key: string; kind: "added" | "removed" | "modified"; before?: string; after?: string }[]
  addedLines: string[]
  removedLines: string[]
  sameBody: boolean
}

const STANDARD_KEYS = new Set([
  "id",
  "title",
  "kind",
  "creators",
  "forms",
  "sources",
  "evidence",
  "confidence",
  "status",
  "updated",
  "medium",
  "palette",
  "prefer_tags",
  "preferTags",
  "avoid_tags",
  "avoidTags",
  "avoid_rules",
  "avoidRules",
])

const VALID_KINDS = new Set<StyleCardKind>(["creator", "form", "intersection", "taste-cluster"])
const VALID_CONFIDENCE = new Set<StyleCardConfidence>(["low", "medium", "high"])
const VALID_STATUS = new Set<StyleCardStatus>(["draft", "active", "archived"])

const ABS_PATH_RE = /(?:^|[\s"'`(])([A-Za-z]:[\\/][^\s"'`)]+|file:\/\/[^\s"'`)]+|\\\\[^\s"'`)]+|%LOCALAPPDATA%[^\s"'`)]*|\/(?:Users|home|var|etc|opt|Volumes)\/[^\s"'`)]+)/i

export function sanitizeSourceRef(value: string): string {
  const trimmed = value.trim()
  if (!trimmed) return ""
  if (/^https?:\/\//i.test(trimmed)) return trimmed
  if (ABS_PATH_RE.test(trimmed)) {
    const clean = trimmed.replace(/^file:\/\/\/?/i, "")
    const parts = clean.split(/[\\/]/).filter(Boolean)
    return parts.at(-1) || "本地参考"
  }
  return trimmed
}

export function sanitizeCardId(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80)
}

export function nextCardId(id: string, cards: StyleCardRecord[]) {
  const used = new Set(cards.map(c => c.meta.id))
  const base = sanitizeCardId(id)
  for (let n = 1; ; n++) {
    const suffix = n === 1 ? "-copy" : "-" + n
    const candidate = base.slice(0, 80 - suffix.length) + suffix
    if (!used.has(candidate)) return candidate
  }
}

export function hasOriginalEvidence(card: StyleCardRecord): boolean {
  return Boolean(card.meta.evidence.hasOriginals)
}

function unquoteYaml(raw: string): string {
  const s = raw.trim()
  if (!s) return ""
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    const inner = s.slice(1, -1)
    return s.startsWith('"')
      ? inner.replace(/\\"/g, '"').replace(/\\\\/g, "\\").replace(/\\n/g, "\n")
      : inner.replace(/''/g, "'")
  }
  // 去掉未加引号时的行尾注释
  const comment = s.match(/^(.*?)\s+#.*$/)
  return (comment ? comment[1] : s).trim()
}

function quoteYaml(value: string): string {
  if (!value) return '""'
  if (/[:#\[\]{}&*!|>'"%@`]|^\s|\s$|^[-?]$/.test(value) || value.includes("\n")) {
    return '"' + value.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n") + '"'
  }
  return value
}

function parseInlineArray(raw: string): string[] {
  const inner = raw.trim().slice(1, -1).trim()
  if (!inner) return []
  const items: string[] = []
  let current = ""
  let quote: '"' | "'" | null = null
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i]
    if (quote) {
      if (ch === "\\" && quote === '"' && i + 1 < inner.length) {
        current += ch + inner[++i]
        continue
      }
      if (ch === quote) quote = null
      current += ch
    } else if (ch === '"' || ch === "'") {
      quote = ch
      current += ch
    } else if (ch === ",") {
      const val = unquoteYaml(current)
      if (val) items.push(val)
      current = ""
    } else {
      current += ch
    }
  }
  const tail = unquoteYaml(current)
  if (tail) items.push(tail)
  return items
}

type TopBlock = { key: string; rawBlock: string; inlineValue: string; subLines: string[] }

function splitTopLevelBlocks(frontmatter: string): TopBlock[] {
  const lines = frontmatter.split("\n")
  const blocks: TopBlock[] = []
  let current: { key: string; lines: string[]; inlineValue: string; subLines: string[] } | null = null
  let pendingComments: string[] = []

  for (const line of lines) {
    const topMatch = line.match(/^([A-Za-z0-9_-]+)\s*:(.*)$/)
    if (topMatch && !/^\s/.test(line)) {
      if (current) {
        blocks.push({
          key: current.key,
          rawBlock: current.lines.join("\n"),
          inlineValue: current.inlineValue,
          subLines: current.subLines,
        })
      }
      const prefix = pendingComments.length ? [...pendingComments, line] : [line]
      pendingComments = []
      current = {
        key: topMatch[1],
        lines: prefix,
        inlineValue: topMatch[2].trim(),
        subLines: [],
      }
      continue
    }
    if (!current) {
      if (line.trim().startsWith("#") || !line.trim()) {
        pendingComments.push(line)
      } else {
        throw new Error("风格卡 YAML 头部格式无法识别：" + line.trim())
      }
      continue
    }
    current.lines.push(line)
    current.subLines.push(line)
  }

  if (current) {
    if (pendingComments.length) current.lines.push(...pendingComments)
    blocks.push({
      key: current.key,
      rawBlock: current.lines.join("\n"),
      inlineValue: current.inlineValue,
      subLines: current.subLines,
    })
  }
  return blocks
}

function parseListBlock(block: TopBlock): string[] {
  const v = block.inlineValue
  if (v.startsWith("[") && v.endsWith("]")) return parseInlineArray(v)
  const items: string[] = []
  for (const line of block.subLines) {
    const m = line.match(/^\s*-\s*(.+)$/)
    if (m) {
      const val = unquoteYaml(m[1])
      if (val) items.push(val)
    }
  }
  if (!items.length && v && v !== "[]" && v !== "~" && v !== "null") {
    const single = unquoteYaml(v)
    if (single) items.push(single)
  }
  return items
}

function parseEvidenceBlock(block?: TopBlock, flatTotal?: string, flatAnalyzed?: string): StyleCardEvidence {
  const extra: Record<string, string> = {}
  let total = flatTotal !== undefined ? Number(unquoteYaml(flatTotal)) : NaN
  let analyzed = flatAnalyzed !== undefined ? Number(unquoteYaml(flatAnalyzed)) : NaN
  let hasOriginals: boolean | undefined
  let note: string | undefined

  if (block) {
    if (block.inlineValue && block.inlineValue.startsWith("{") && block.inlineValue.endsWith("}")) {
      for (const pair of block.inlineValue.slice(1, -1).split(",")) {
        const idx = pair.indexOf(":")
        if (idx === -1) continue
        const k = pair.slice(0, idx).trim()
        const v = unquoteYaml(pair.slice(idx + 1))
        if (k === "total") total = Number(v)
        else if (k === "analyzed") analyzed = Number(v)
        else if (k === "hasOriginals" || k === "has_originals") hasOriginals = v === "true"
        else if (k === "note") note = v
        else if (k) extra[k] = v
      }
    } else {
      for (const line of block.subLines) {
        const trimmed = line.trim()
        if (!trimmed || trimmed.startsWith("#")) continue
        const m = trimmed.match(/^([A-Za-z0-9_-]+)\s*:(.*)$/)
        if (!m) continue
        const k = m[1]
        const v = unquoteYaml(m[2])
        if (k === "total") total = Number(v)
        else if (k === "analyzed") analyzed = Number(v)
        else if (k === "hasOriginals" || k === "has_originals") hasOriginals = v === "true"
        else if (k === "note") note = v
        else extra[k] = v
      }
    }
  }

  const safeTotal = Number.isFinite(total) && total >= 0 ? Math.floor(total) : 1
  const safeAnalyzed = Number.isFinite(analyzed) && analyzed >= 0 ? Math.min(Math.floor(analyzed), safeTotal) : 0
  return {
    total: safeTotal,
    analyzed: safeAnalyzed,
    ...(hasOriginals !== undefined ? { hasOriginals } : {}),
    ...(note ? { note } : {}),
    ...(Object.keys(extra).length ? { extra } : {}),
  }
}

function normalizeTagKey(raw: string): string {
  return raw.trim()
}

export function inferMediumFromText(forms: string[], body: string, explicit?: string): string {
  const all = [explicit ?? "", ...forms, body.slice(0, 600)].join(" ").toLowerCase()
  if (explicit && (taxonomy.medium.tags as Record<string, string>)[explicit]) return explicit
  if (/\b(poster|posters|print-poster)\b|海报/.test(all)) return "poster"
  if (/\b(web|website|landing|web-ui|webpage)\b|网页|网站/.test(all)) return "web"
  if (/\b(packaging|package|box|bottle)\b|包装|礼盒/.test(all)) return "packaging"
  if (/\b(photo|photography|editorial-photo)\b|摄影/.test(all)) return "photo"
  if (/\b(illustration)\b|插画/.test(all)) return "illustration"
  if (/\b(print|magazine|editorial|book)\b|出版物|杂志/.test(all)) return "print"
  return "poster"
}

export function extractPaletteFromText(explicit: string[], body: string): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const hex of explicit) {
    const clean = hex.trim().toLowerCase()
    if (/^#[0-9a-f]{6}$/.test(clean) && !seen.has(clean)) {
      seen.add(clean)
      out.push(clean)
    }
  }
  const matches = body.match(/#[0-9a-fA-F]{6}\b/g) ?? []
  for (const hex of matches) {
    const clean = hex.toLowerCase()
    if (!seen.has(clean)) {
      seen.add(clean)
      out.push(clean)
    }
    if (out.length >= 6) break
  }
  return out
}

const KNOWN_AXES: Exclude<Feature, "medium" | "mood">[] = [
  "color",
  "composition",
  "shape",
  "texture",
  "light",
  "density",
  "typography",
]

function scanTagsFromBody(body: string) {
  const preferTags = new Set<string>()
  const avoidTags = new Set<string>()
  const avoidRules: string[] = []

  const lines = body.split("\n")
  let inAvoidSection = false
  for (const rawLine of lines) {
    const line = rawLine.trim()
    if (/^#{1,6}\s+/.test(line)) {
      inAvoidSection = /避免|禁止|忌用|avoid|anti-pattern|don't/i.test(line)
      continue
    }
    if (!line) continue
    const bullet = line.replace(/^[-*]\s+/, "")
    const isAvoidLine = inAvoidSection || /^(避免|不要|禁止|忌|avoid\s*:)/i.test(bullet)
    if (isAvoidLine && /^[-*]\s+/.test(line)) {
      avoidRules.push(bullet)
    }
    for (const axis of KNOWN_AXES) {
      const tagsMap = taxonomy[axis].tags as Record<string, string>
      for (const [tag, zh] of Object.entries(tagsMap)) {
        const hit =
          bullet.includes(zh) ||
          new RegExp(`\\b${axis}/${tag}\\b`, "i").test(bullet)
        if (!hit) continue
        if (isAvoidLine || new RegExp(`(?:避免|不要|忌|排斥|不喜欢)[^。；;]*${zh}`).test(bullet)) {
          avoidTags.add(`${axis}/${tag}`)
        } else {
          preferTags.add(`${axis}/${tag}`)
        }
      }
    }
  }
  return {
    preferTags: [...preferTags],
    avoidTags: [...avoidTags],
    avoidRules,
  }
}

export function extractCardSignals(card: StyleCardRecord) {
  const medium = inferMediumFromText(card.meta.forms, card.body, card.meta.medium)
  const palette = extractPaletteFromText(card.meta.palette ?? [], card.body)
  // 个人卡正文包含说明及落选项，不能从中反推新标签。
  const scanned = card.meta.sources.includes("tasteos:personal-confirmed")
    ? { preferTags: [], avoidTags: [], avoidRules: [] }
    : scanTagsFromBody(card.body)
  const preferTags = (card.meta.preferTags?.length ? card.meta.preferTags : scanned.preferTags).map(normalizeTagKey)
  const avoidTags = (card.meta.avoidTags?.length ? card.meta.avoidTags : scanned.avoidTags).map(normalizeTagKey)
  const avoidRules = card.meta.avoidRules?.length ? card.meta.avoidRules : scanned.avoidRules
  return { medium, palette, preferTags, avoidTags, avoidRules }
}

export function parseStyleCard(markdown: string, sourceFile?: string): StyleCardRecord {
  const normalized = markdown.replace(/\r\n/g, "\n").replace(/^\uFEFF/, "")
  const match = normalized.match(/^\s*---\n([\s\S]*?)\n---(?:\n([\s\S]*))?$/)
  if (!match) {
    throw new Error("未找到有效 YAML 风格卡头部（需以 --- 包裹）")
  }
  const frontmatter = match[1]
  const body = (match[2] ?? "").replace(/^\n+/, "").replace(/\s+$/, "")
  const blocks = splitTopLevelBlocks(frontmatter)
  const blockMap = new Map<string, TopBlock>()
  const fieldOrder: string[] = []
  const unknownFields: Record<string, string> = {}

  for (const block of blocks) {
    if (blockMap.has(block.key) || Object.hasOwn(Object.prototype, block.key)) throw new Error("重复或保留的 YAML 字段 " + block.key)
    blockMap.set(block.key, block)
    fieldOrder.push(block.key)
    if (!STANDARD_KEYS.has(block.key)) {
      unknownFields[block.key] = block.rawBlock
    }
  }

  const rawId = unquoteYaml(blockMap.get("id")?.inlineValue ?? "")
  if (!rawId || !/^[A-Za-z0-9_-]{1,80}$/.test(rawId)) {
    throw new Error("风格卡缺少有效 id（仅支持字母、数字、下划线或连字符，长度 1–80）")
  }
  const title = unquoteYaml(blockMap.get("title")?.inlineValue ?? "")
  if (!title) {
    throw new Error("风格卡缺少 title")
  }
  const rawKind = unquoteYaml(blockMap.get("kind")?.inlineValue ?? "") as StyleCardKind
  if (!VALID_KINDS.has(rawKind)) {
    throw new Error(`风格卡 kind 无效「${rawKind || "空"}」，仅支持 creator / form / intersection / taste-cluster`)
  }

  const creators = blockMap.has("creators") ? parseListBlock(blockMap.get("creators")!) : []
  const forms = blockMap.has("forms") ? parseListBlock(blockMap.get("forms")!) : []
  const sources = (blockMap.has("sources") ? parseListBlock(blockMap.get("sources")!) : [])
    .map(sanitizeSourceRef)
    .filter(Boolean)

  const flatTotal = blockMap.get("works_total")?.inlineValue
  const flatAnalyzed = blockMap.get("works_analyzed")?.inlineValue
  if (blockMap.has("evidence")) {
    const eb = blockMap.get("evidence")!
    for (const line of eb.subLines) {
      const m = line.trim().match(/^(total|analyzed)\s*:(.*)$/)
      if (m) {
        const n = Number(unquoteYaml(m[2]))
        if (!Number.isFinite(n) || n < 0) {
          throw new Error(`风格卡 evidence.${m[1]} 必须为非负数字`)
        }
      }
    }
  }
  const evidence = parseEvidenceBlock(blockMap.get("evidence"), flatTotal, flatAnalyzed)
  // 外部导入风格卡默认无本地原图绑定
  evidence.hasOriginals = false

  const rawConf = (unquoteYaml(blockMap.get("confidence")?.inlineValue ?? "low") || "low") as StyleCardConfidence
  if (!VALID_CONFIDENCE.has(rawConf)) {
    throw new Error(`风格卡 confidence 无效「${rawConf}」`)
  }
  let confidence: StyleCardConfidence = rawConf
  let confidenceAdjusted = false
  if (evidence.analyzed <= 1 && confidence !== "low") {
    confidence = "low"
    confidenceAdjusted = true
  }

  const rawStatus = (unquoteYaml(blockMap.get("status")?.inlineValue ?? "active") || "active") as StyleCardStatus
  const status: StyleCardStatus = VALID_STATUS.has(rawStatus) ? rawStatus : "active"
  const updated = unquoteYaml(blockMap.get("updated")?.inlineValue ?? "") || new Date().toISOString().slice(0, 10)

  const medium = blockMap.has("medium") ? unquoteYaml(blockMap.get("medium")!.inlineValue) : undefined
  const palette = blockMap.has("palette") ? parseListBlock(blockMap.get("palette")!) : undefined
  const preferBlock = blockMap.get("preferTags") ?? blockMap.get("prefer_tags")
  const avoidBlock = blockMap.get("avoidTags") ?? blockMap.get("avoid_tags")
  const avoidRulesBlock = blockMap.get("avoidRules") ?? blockMap.get("avoid_rules")

  const meta: StyleCardMeta = {
    id: rawId,
    title,
    kind: rawKind,
    creators,
    forms,
    sources,
    evidence,
    confidence,
    status,
    updated,
    ...(medium ? { medium } : {}),
    ...(palette?.length ? { palette } : {}),
    ...(preferBlock ? { preferTags: parseListBlock(preferBlock) } : {}),
    ...(avoidBlock ? { avoidTags: parseListBlock(avoidBlock) } : {}),
    ...(avoidRulesBlock ? { avoidRules: parseListBlock(avoidRulesBlock) } : {}),
  }

  return {
    meta,
    body,
    fieldOrder,
    unknownFields,
    ...(sourceFile ? { sourceFile: sanitizeSourceRef(sourceFile) } : {}),
    importedAt: Date.now(),
    ...(confidenceAdjusted ? { confidenceAdjusted: true } : {}),
  }
}

function formatListYaml(key: string, values: string[]): string {
  if (!values.length) return `${key}: []`
  return `${key}:\n` + values.map((v) => `  - ${quoteYaml(v)}`).join("\n")
}

function formatEvidenceYaml(evidence: StyleCardEvidence): string {
  const total = Math.max(0, Math.floor(evidence.total))
  const analyzed = Math.max(0, Math.min(total, Math.floor(evidence.analyzed)))
  const lines = ["evidence:", `  total: ${total}`, `  analyzed: ${analyzed}`]
  if (evidence.hasOriginals !== undefined) {
    lines.push(`  has_originals: ${evidence.hasOriginals ? "true" : "false"}`)
  }
  if (evidence.note) {
    lines.push(`  note: ${quoteYaml(evidence.note)}`)
  }
  if (evidence.extra) {
    for (const [k, v] of Object.entries(evidence.extra)) {
      lines.push(`  ${k}: ${quoteYaml(v)}`)
    }
  }
  return lines.join("\n")
}

export function serializeStyleCard(card: StyleCardRecord): string {
  const { meta } = card
  const confidence: StyleCardConfidence = meta.evidence.analyzed <= 1 ? "low" : meta.confidence
  const sanitizedSources = meta.sources.map(sanitizeSourceRef).filter(Boolean)

  const standardBlocks: Record<string, string | undefined> = {
    id: `id: ${quoteYaml(meta.id)}`,
    title: `title: ${quoteYaml(meta.title)}`,
    kind: `kind: ${quoteYaml(meta.kind)}`,
    creators: formatListYaml("creators", meta.creators),
    forms: formatListYaml("forms", meta.forms),
    sources: formatListYaml("sources", sanitizedSources),
    evidence: formatEvidenceYaml(meta.evidence),
    confidence: `confidence: ${confidence}`,
    status: `status: ${meta.status}`,
    updated: `updated: ${quoteYaml(meta.updated)}`,
    medium: meta.medium ? `medium: ${quoteYaml(meta.medium)}` : undefined,
    palette: meta.palette?.length ? formatListYaml("palette", meta.palette) : undefined,
    prefer_tags: meta.preferTags?.length ? formatListYaml("prefer_tags", meta.preferTags) : undefined,
    preferTags: undefined,
    avoid_tags: meta.avoidTags?.length ? formatListYaml("avoid_tags", meta.avoidTags) : undefined,
    avoidTags: undefined,
    avoid_rules: meta.avoidRules?.length ? formatListYaml("avoid_rules", meta.avoidRules) : undefined,
    avoidRules: undefined,
  }

  const emitted = new Set<string>()
  const yamlParts: string[] = []
  const order = card.fieldOrder.length
    ? card.fieldOrder
    : ["id", "title", "kind", "creators", "forms", "sources", "evidence", "confidence", "status", "updated"]

  for (const key of order) {
    if (key in card.unknownFields) {
      yamlParts.push(card.unknownFields[key])
      emitted.add(key)
      continue
    }
    const mappedKey = key === "preferTags" ? "prefer_tags" : key === "avoidTags" ? "avoid_tags" : key === "avoidRules" ? "avoid_rules" : key
    const block = standardBlocks[mappedKey]
    if (block !== undefined && !emitted.has(mappedKey)) {
      yamlParts.push(block)
      emitted.add(mappedKey)
    }
  }

  for (const key of [
    "id",
    "title",
    "kind",
    "creators",
    "forms",
    "sources",
    "evidence",
    "confidence",
    "status",
    "updated",
    "medium",
    "palette",
    "prefer_tags",
    "avoid_tags",
    "avoid_rules",
  ]) {
    if (!emitted.has(key) && standardBlocks[key] !== undefined) {
      yamlParts.push(standardBlocks[key]!)
      emitted.add(key)
    }
  }

  for (const [key, raw] of Object.entries(card.unknownFields)) {
    if (!emitted.has(key)) {
      yamlParts.push(raw)
      emitted.add(key)
    }
  }

  const body = card.body.replace(/\r\n/g, "\n").trim()
  return "---\n" + yamlParts.join("\n") + "\n---\n\n" + (body ? body + "\n" : "")
}

const DIFF_LABELS: Record<string, string> = {
  title: "卡片名称",
  kind: "类型",
  creators: "创作者",
  forms: "形式标签",
  sources: "来源记录",
  evidence: "证据统计",
  confidence: "置信度",
  status: "状态",
  updated: "更新时间",
  medium: "载体",
  palette: "色板",
  preferTags: "偏好特征",
  avoidTags: "回避特征",
  avoidRules: "避免规则",
}

export function diffStyleCard(existing: StyleCardRecord, incoming: StyleCardRecord): StyleCardDiff {
  const fields: StyleCardDiffField[] = []
  const pairs: [string, string, string][] = [
    ["title", existing.meta.title, incoming.meta.title],
    ["kind", existing.meta.kind, incoming.meta.kind],
    ["creators", existing.meta.creators.join(", "), incoming.meta.creators.join(", ")],
    ["forms", existing.meta.forms.join(", "), incoming.meta.forms.join(", ")],
    ["sources", existing.meta.sources.join(", "), incoming.meta.sources.join(", ")],
    [
      "evidence",
      `${existing.meta.evidence.analyzed}/${existing.meta.evidence.total}`,
      `${incoming.meta.evidence.analyzed}/${incoming.meta.evidence.total}`,
    ],
    ["confidence", existing.meta.confidence, incoming.meta.confidence],
    ["status", existing.meta.status, incoming.meta.status],
    ["updated", existing.meta.updated, incoming.meta.updated],
    ["medium", existing.meta.medium ?? "", incoming.meta.medium ?? ""],
    ["palette", (existing.meta.palette ?? []).join(", "), (incoming.meta.palette ?? []).join(", ")],
    ["preferTags", (existing.meta.preferTags ?? []).join(", "), (incoming.meta.preferTags ?? []).join(", ")],
    ["avoidTags", (existing.meta.avoidTags ?? []).join(", "), (incoming.meta.avoidTags ?? []).join(", ")],
    ["avoidRules", (existing.meta.avoidRules ?? []).join("；"), (incoming.meta.avoidRules ?? []).join("；")],
  ]
  for (const [field, before, after] of pairs) {
    if (before !== after) {
      fields.push({ field, label: DIFF_LABELS[field] ?? field, before: before || "（空）", after: after || "（空）" })
    }
  }

  const allUnknown = new Set([...Object.keys(existing.unknownFields), ...Object.keys(incoming.unknownFields)])
  const unknownChanged: StyleCardDiff["unknownChanged"] = []
  for (const key of allUnknown) {
    const a = existing.unknownFields[key]
    const b = incoming.unknownFields[key]
    if (a === undefined && b !== undefined) unknownChanged.push({ key, kind: "added", after: b })
    else if (a !== undefined && b === undefined) unknownChanged.push({ key, kind: "removed", before: a })
    else if (a !== b) unknownChanged.push({ key, kind: "modified", before: a, after: b })
  }

  const oldLines = existing.body.replace(/\r\n/g, "\n").split("\n").filter((l) => l.trim())
  const newLines = incoming.body.replace(/\r\n/g, "\n").split("\n").filter((l) => l.trim())
  const oldSet = new Set(oldLines)
  const newSet = new Set(newLines)
  const addedLines = newLines.filter((l) => !oldSet.has(l))
  const removedLines = oldLines.filter((l) => !newSet.has(l))
  const sameBody = existing.body.trim() === incoming.body.trim()

  return {
    same: fields.length === 0 && unknownChanged.length === 0 && sameBody,
    fields,
    unknownChanged,
    addedLines,
    removedLines,
    sameBody,
  }
}

export function describeAxisTag(topic: string): string {
  const parts = topic.split("/")
  const [axis, tag] = parts.length === 3 ? [parts[1], parts[2]] : [parts[0], parts[1]]
  const axisObj = taxonomy[axis as Feature]
  if (!axisObj) return topic
  const zh = (axisObj.tags as Record<string, string>)[tag]
  return zh ? `${axisObj.name}·${zh}` : topic
}

export function buildStyleCardFromTaste(input: {
  id: string
  title: string
  kind: StyleCardKind
  medium: string
  saved: Saved[]
  rounds: Round[]
  history?: Source[]
  works: Artwork[]
}): StyleCardRecord {
  const id = sanitizeCardId(input.id) || `taste-card-${Date.now().toString(36)}`
  const mediumLabel = (taxonomy.medium.tags as Record<string, string>)[input.medium] ?? input.medium
  const preferTags = new Set<string>()
  const avoidTags = new Set<string>()
  const notes: string[] = []
  const observations = new Map(input.history?.map(o => [o.id, o.hash]))
  const supported = new Set<string>()

  for (const s of input.saved) {
    if (s.value.state !== "confirmed" || s.value.project) continue
    const [m, axis, tag] = s.topic.split("/")
    if (m !== input.medium || axis === "mood") continue
    const dir = effective(s.topic, s.value, "")
    if (dir === "prefer") preferTags.add(`${axis}/${tag}`)
    else if (dir === "avoid") avoidTags.add(`${axis}/${tag}`)
    else if (s.value.text.trim()) notes.push(s.value.text.trim())
    if (dir !== "note") for (const obsId of s.value.basis.support) {
      const hash = observations.get(obsId)
      if (hash) supported.add(hash)
    }
  }

  const calFindings: string[] = []
  for (const r of input.rounds) {
    if (r.project || isEngineeringRound(r)) continue
    for (const f of findings(r)) {
      const dec = r.decisions.find((d) => d.key === f.key && d.state === "confirmed")
      if (!dec) continue
      const [m, axis, , , winTag] = f.key.split("/")
      if (m !== input.medium) continue
      if (dec.note) {
        calFindings.push(`${dec.note}（仅说明）`)
      } else {
        preferTags.add(`${axis}/${winTag}`)
        calFindings.push(f.title)
      }
      if (!dec.note) for (const v of f.support) {
        if (v.choice === "left" || v.choice === "right") supported.add(v[v.choice].hash)
      }
    }
  }

  const colorCounts = new Map<string, number>()
  const matched = new Set<string>()
  for (const w of input.works) {
    if (!w.hash || !supported.has(w.hash) || matched.has(w.hash)) continue
    matched.add(w.hash)
    for (const c of w.colors.slice(0, 3)) {
      const hex = c.toLowerCase()
      if (/^#[0-9a-f]{6}$/.test(hex)) colorCounts.set(hex, (colorCounts.get(hex) ?? 0) + 1)
    }
  }
  const palette = [...colorCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([c]) => c)

  const total = new Set(input.works.map(w => w.hash).filter(Boolean)).size
  const analyzed = matched.size
  const confidence: StyleCardConfidence = analyzed <= 1 ? "low" : analyzed >= 8 ? "high" : "medium"
  const today = new Date().toISOString().slice(0, 10)

  const bodyLines = [
    `# ${input.title.trim()}`,
    "",
    `由 TasteOS 个人已确认偏好（${mediumLabel}）导出的兼容风格卡，不包含本地原图与绝对路径。`,
    "",
    "## 视觉偏好",
    ...(preferTags.size ? [...preferTags].map((t) => `- 偏好 ${describeAxisTag(t)}`) : ["- 暂无结构化正向标签"]),
    ...(calFindings.length ? ["", "## 校准取舍", ...calFindings.map((c) => `- ${c}`)] : []),
    ...(notes.length ? ["", "## 补充说明", ...notes.map((n) => `- ${n}`)] : []),
    "",
    "## 避免项",
    ...(avoidTags.size ? [...avoidTags].map((t) => `- 避免 ${describeAxisTag(t)}`) : ["- 暂无明确回避项"]),
  ]
  if (palette.length) {
    bodyLines.push("", "## 参考色板", `- ${palette.join("  ")}`)
  }

  return {
    meta: {
      id,
      title: input.title.trim(),
      kind: input.kind,
      creators: [],
      forms: [input.medium],
      sources: ["tasteos:personal-confirmed"],
      evidence: {
        total: Math.max(total, analyzed),
        analyzed,
        hasOriginals: false,
        note: "仅汇总已确认偏好与非工程校准取舍，已排除原图与路径",
      },
      confidence,
      status: "active",
      updated: today,
      medium: input.medium,
      palette,
      preferTags: [...preferTags],
      avoidTags: [...avoidTags],
    },
    body: bodyLines.join("\n"),
    fieldOrder: [
      "id",
      "title",
      "kind",
      "creators",
      "forms",
      "sources",
      "evidence",
      "confidence",
      "status",
      "updated",
      "medium",
      "palette",
      "prefer_tags",
      "avoid_tags",
    ],
    unknownFields: {},
  }
}
