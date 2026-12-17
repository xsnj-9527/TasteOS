import contrastsData from "./contrasts.json" with { type: "json" }
import taxonomy from "./taxonomy.json" with { type: "json" }
import type { Feature } from "./observations.ts"
import { contrasts, describe, effective, type Artwork, type Saved } from "./taste.ts"
import { findings, isEngineeringRound, type Round } from "./refine.ts"
import {
  describeAxisTag,
  extractCardSignals,
  hasOriginalEvidence,
  STYLE_CARD_KINDS,
  type StyleCardRecord,
} from "./styleCard.ts"

export type StudioMedium = "web" | "poster"
export type ApplyIntensity = "restrained" | "balanced" | "expressive"
export type ConflictChoice = "prefer_primary" | "prefer_secondary" | "project_exception"

export const MEDIUM_LABELS: Record<StudioMedium, string> = {
  web: "网页",
  poster: "海报",
}

export const INTENSITY_LABELS: Record<ApplyIntensity, { title: string; hint: string }> = {
  restrained: { title: "克制", hint: "仅作用于封面与焦点区，正文与信息区优先保证清晰克制" },
  balanced: { title: "均衡", hint: "将偏好特征稳定融入主视觉、版式节奏与局部材质细节" },
  expressive: { title: "鲜明", hint: "强化造型、色彩与肌理的辨识度，形成鲜明的视觉个性" },
}

export type StudioProject = {
  id: string
  title: string
  medium: StudioMedium
  notes: string
  intensity: ApplyIntensity
  cardIds: string[]
  includeTaste: boolean
  includeCalibration: boolean
  resolutions: Record<string, { choice: ConflictChoice; note?: string }>
  edit?: { source: string; text: string }
  updated: number
  exported?: string
}

export type SignalItem = {
  medium: string
  axis: Exclude<Feature, "medium" | "mood">
  tag: string
  polarity: "prefer" | "avoid"
  priority: number
  sameMedium: boolean
  projectScoped: boolean
  sourceKind: "taste" | "calibration" | "card"
  sourceId: string
  sourceLabel: string
  text: string
}

export type StudioConflictSide = {
  key: string
  label: string
  source: string
  detail: string
  priority: number
}

export type StudioConflict = {
  id: string
  axis: Exclude<Feature, "medium" | "mood">
  summary: string
  priorityHint: string
  primary: StudioConflictSide
  secondary: StudioConflictSide
  options: { value: ConflictChoice; label: string }[]
}

export type StudioContext = {
  works: Artwork[]
  saved: Saved[]
  rounds: Round[]
  cards: StyleCardRecord[]
}

export type BriefResult = {
  markdown: string
  conflicts: StudioConflict[]
  unresolvedCount: number
  crossMediumCount: number
  usedCardIds: string[]
  rejectedCount: number
  privacyIssues: string[]
}

export function createStudioProject(partial?: Partial<StudioProject>): StudioProject {
  return {
    id: partial?.id || (globalThis.crypto?.randomUUID?.() ?? `proj-${Date.now().toString(36)}`),
    title: partial?.title ?? "个人电影观后感网站",
    medium: partial?.medium ?? "web",
    notes: partial?.notes ?? "",
    intensity: partial?.intensity ?? "restrained",
    cardIds: partial?.cardIds ?? [],
    includeTaste: partial?.includeTaste ?? true,
    includeCalibration: partial?.includeCalibration ?? true,
    resolutions: partial?.resolutions ?? {},
    ...(partial?.edit ? { edit: partial.edit } : {}),
    updated: partial?.updated ?? Date.now(),
    ...(partial?.exported ? { exported: partial.exported } : {}),
  }
}

export function mediumName(code: string): string {
  return (taxonomy.medium.tags as Record<string, string>)[code] ?? code
}

export function collectStudioInputs(project: StudioProject, context: StudioContext) {
  const projectTitle = project.title.trim()
  const signals: SignalItem[] = []
  const customNotes: { text: string; sameMedium: boolean; sourceLabel: string }[] = []
  const calibrationSummaries: { text: string; sameMedium: boolean; projectScoped: boolean }[] = []
  let rejectedCount = 0

  if (project.includeTaste) {
    for (const s of context.saved) {
      if (s.value.state === "rejected" || s.value.state === "later") {
        rejectedCount++
        continue
      }
      if (s.value.state !== "confirmed") continue
      if (s.value.project && s.value.project !== projectTitle) continue
      const [m, axis, tag] = s.topic.split("/") as [string, Feature, string]
      if (axis === "medium" || axis === "mood") continue
      const sameMedium = m === project.medium
      const projectScoped = Boolean(s.value.project && s.value.project === projectTitle)
      const dir = effective(s.topic, s.value, s.value.project || "")
      const label = describe(s.topic)
      if (dir === "note") {
        if (s.value.text.trim()) {
          customNotes.push({
            text: s.value.text.trim(),
            sameMedium,
            sourceLabel: `个人品味 · ${label.medium}（仅作说明）`,
          })
        }
        continue
      }
      const priority = (sameMedium ? 80 : 60) + (projectScoped ? 20 : 0)
      signals.push({
        medium: m,
        axis,
        tag,
        polarity: dir,
        priority,
        sameMedium,
        projectScoped,
        sourceKind: "taste",
        sourceId: s.topic,
        sourceLabel: `个人品味（${label.medium}${projectScoped ? ` · 项目「${s.value.project}」` : ""}）`,
        text: s.value.text,
      })
    }
  } else {
    for (const s of context.saved) {
      if (s.value.state === "rejected") rejectedCount++
    }
  }

  if (project.includeCalibration) {
    for (const r of context.rounds) {
      if (isEngineeringRound(r)) continue
      if (r.project && r.project !== projectTitle) continue
      const projectScoped = Boolean(r.project && r.project === projectTitle)
      for (const f of findings(r)) {
        const dec = r.decisions.find((d) => d.key === f.key && d.state === "confirmed")
        if (!dec) continue
        const [m, axisRaw, , , winTag] = f.key.split("/")
        const axis = axisRaw as Exclude<Feature, "medium" | "mood">
        const sameMedium = m === project.medium
        if (dec.note) {
          calibrationSummaries.push({
            text: `${dec.note}（校准仅作说明，不转入方向）`,
            sameMedium,
            projectScoped,
          })
          continue
        }
        const priority = (sameMedium ? 78 : 58) + (projectScoped ? 20 : 0)
        signals.push({
          medium: m,
          axis,
          tag: winTag,
          polarity: "prefer",
          priority,
          sameMedium,
          projectScoped,
          sourceKind: "calibration",
          sourceId: f.key,
          sourceLabel: `偏好校准（${mediumName(m)}${projectScoped ? ` · 项目「${r.project}」` : ""}）`,
          text: f.title,
        })

      }
    }
  }

  const cardMap = new Map(context.cards.map((c) => [c.meta.id, c]))
  const selectedCards = project.cardIds.map((id) => cardMap.get(id)).filter((c): c is StyleCardRecord => !!c)
  const cardAvoidRules: { text: string; source: string; sameMedium: boolean }[] = []

  selectedCards.forEach((card, cardIdx) => {
    const sig = extractCardSignals(card)
    const sameMedium = sig.medium === project.medium
    const basePriority = (sameMedium ? 45 : 30) - cardIdx * 0.1
    for (const axisTag of sig.preferTags) {
      const [axisRaw, tag] = axisTag.split("/")
      const axis = axisRaw as Exclude<Feature, "medium" | "mood">
      if (!tag || axisRaw === "medium" || axisRaw === "mood" || !Object.hasOwn(taxonomy[axis]?.tags ?? {}, tag)) continue
      signals.push({
        medium: sig.medium,
        axis,
        tag,
        polarity: "prefer",
        priority: basePriority,
        sameMedium,
        projectScoped: false,
        sourceKind: "card",
        sourceId: card.meta.id,
        sourceLabel: `风格卡「${card.meta.id}」`,
        text: `${mediumName(sig.medium)}建议采用「${(taxonomy[axis].tags as Record<string, string>)[tag]}」`,
      })
    }
    for (const axisTag of sig.avoidTags) {
      const [axisRaw, tag] = axisTag.split("/")
      const axis = axisRaw as Exclude<Feature, "medium" | "mood">
      if (!tag || axisRaw === "medium" || axisRaw === "mood" || !Object.hasOwn(taxonomy[axis]?.tags ?? {}, tag)) continue
      signals.push({
        medium: sig.medium,
        axis,
        tag,
        polarity: "avoid",
        priority: basePriority,
        sameMedium,
        projectScoped: false,
        sourceKind: "card",
        sourceId: card.meta.id,
        sourceLabel: `风格卡「${card.meta.id}」`,
        text: `避免在${mediumName(sig.medium)}使用「${(taxonomy[axis].tags as Record<string, string>)[tag]}」`,
      })
    }
    for (const rule of sig.avoidRules) {
      cardAvoidRules.push({ text: rule, source: card.meta.id, sameMedium })
    }
  })

  // 聚合色板：先选中的风格卡色板，再补全本地收藏高频采样色（脱敏无路径）。
  const palette: string[] = []
  const seenColor = new Set<string>()
  for (const card of selectedCards) {
    for (const hex of extractCardSignals(card).palette) {
      if (!seenColor.has(hex)) {
        seenColor.add(hex)
        palette.push(hex)
      }
      if (palette.length >= 5) break
    }
    if (palette.length >= 5) break
  }
  if (project.includeTaste && palette.length < 5) {
    const counts = new Map<string, number>()
    for (const w of context.works) {
      for (const c of w.colors.slice(0, 3)) {
        const hex = c.toLowerCase()
        if (/^#[0-9a-f]{6}$/.test(hex)) counts.set(hex, (counts.get(hex) ?? 0) + 1)
      }
    }
    for (const [hex] of [...counts.entries()].sort((a, b) => b[1] - a[1])) {
      if (!seenColor.has(hex)) {
        seenColor.add(hex)
        palette.push(hex)
      }
      if (palette.length >= 6) break
    }
  }

  return {
    signals,
    customNotes,
    calibrationSummaries,
    selectedCards,
    cardAvoidRules,
    palette,
    rejectedCount,
  }
}

function buildPriorityHint(a: SignalItem, b: SignalItem): string {
  if (a.projectScoped && !b.projectScoped) return "当前项目限定的已确认偏好优先于泛化偏好与风格卡。"
  if (a.sourceKind !== "card" && b.sourceKind === "card") return "已确认的个人品味与校准取舍优先于参考风格卡。"
  if (a.sameMedium && !b.sameMedium) return "同媒介偏好直接适用，优先于跨媒介推断。"
  if (a.sourceKind === "card" && b.sourceKind === "card") return "两张风格卡存在互斥特征，按启用顺序优先前一张。"
  return "优先项具备更高的来源权重，请确认本次项目取舍。"
}

export function detectConflicts(signals: SignalItem[]): StudioConflict[] {
  const conflicts: StudioConflict[] = []
  const seenIds = new Set<string>()
  const sorted = [...signals].sort((a, b) => b.priority - a.priority)

  for (let i = 0; i < sorted.length; i++) {
    for (let j = i + 1; j < sorted.length; j++) {
      const a = sorted[i]
      const b = sorted[j]
      if (a.axis !== b.axis) continue

      let conflictId = ""
      let summary = ""
      if (a.tag === b.tag && a.polarity !== b.polarity) {
        conflictId = `polarity:${a.axis}/${a.tag}`
        const tagDesc = describeAxisTag(`${a.axis}/${a.tag}`)
        summary = `围绕「${tagDesc}」存在喜欢与回避冲突`
      } else if (a.tag !== b.tag && a.polarity === "prefer" && b.polarity === "prefer") {
        const pair = (contrasts[a.axis] ?? contrastsData[a.axis] ?? []).find(
          (group) => group.includes(a.tag) && group.includes(b.tag)
        )
        if (!pair) continue
        conflictId = `contrast:${a.axis}/${[a.tag, b.tag].sort().join("+")}`
        const t1 = describeAxisTag(`${a.axis}/${a.tag}`)
        const t2 = describeAxisTag(`${b.axis}/${b.tag}`)
        summary = `${taxonomy[a.axis].name}维度冲突：「${t1}」与「${t2}」互相排斥`
      } else {
        continue
      }

      if (seenIds.has(conflictId)) continue
      seenIds.add(conflictId)
      const [primary, secondary] = a.priority >= b.priority ? [a, b] : [b, a]
      const pTag = `${primary.axis}/${primary.tag}`
      const sTag = `${secondary.axis}/${secondary.tag}`
      const pLabel = `${primary.polarity === "avoid" ? "回避" : "采用"}${describeAxisTag(pTag)}`
      const sLabel = `${secondary.polarity === "avoid" ? "回避" : "采用"}${describeAxisTag(sTag)}`

      conflicts.push({
        id: conflictId,
        axis: primary.axis,
        summary,
        priorityHint: buildPriorityHint(primary, secondary),
        primary: {
          key: `${pTag}:${primary.polarity}`,
          label: pLabel,
          source: primary.sourceLabel,
          detail: primary.text,
          priority: primary.priority,
        },
        secondary: {
          key: `${sTag}:${secondary.polarity}`,
          label: sLabel,
          source: secondary.sourceLabel,
          detail: secondary.text,
          priority: secondary.priority,
        },
        options: [
          { value: "prefer_primary", label: `本次采用「${pLabel}」（${primary.sourceLabel}）` },
          { value: "prefer_secondary", label: `改用「${sLabel}」（${secondary.sourceLabel}）` },
          { value: "project_exception", label: "记为本次项目例外，折中处理（不改长期偏好）" },
        ],
      })
    }
  }
  return conflicts
}

export function auditBriefPrivacy(markdown: string, works: Artwork[]): string[] {
  const issues: string[] = []
  if (/(?:^|[^a-z0-9])[a-z]:[\\/]|\\\\[^\\\s]+\\|file:\/\/|%(?:LOCALAPPDATA|USERPROFILE|APPDATA)%|\/(?:Users|home)\//i.test(markdown)) {
    issues.push("检测到疑似本地文件路径或环境变量字样")
  }
  if (/\bsk-[A-Za-z0-9_-]{16,}/.test(markdown)) {
    issues.push("检测到疑似 API 密钥格式文本")
  }
  for (const w of works) {
    const maybePath = (w as Artwork & { path?: string }).path
    if (maybePath && maybePath.length > 6 && markdown.includes(maybePath)) {
      issues.push("简报中包含本地收藏原图路径")
      break
    }
  }
  return issues
}

function tagZh(axis: Exclude<Feature, "medium" | "mood">, tag: string): string {
  return (taxonomy[axis].tags as Record<string, string>)[tag] ?? tag
}

function formatScopedRule(sig: SignalItem): string {
  const scopeTag = sig.sameMedium ? "直接适用" : "跨媒介推断，待验证"
  return `${sig.text}（来源：${sig.sourceLabel} · ${scopeTag}）`
}

export function generateBrief(project: StudioProject, context: StudioContext): BriefResult {
  const title = project.title.trim() || "未命名视觉项目"
  const isWeb = project.medium === "web"
  const intensityInfo = INTENSITY_LABELS[project.intensity]
  const inputs = collectStudioInputs(project, context)
  const conflicts = detectConflicts(inputs.signals)

  const suppressedKeys = new Set<string>()
  const conflictLines: string[] = []
  let unresolvedCount = 0

  for (const c of conflicts) {
    const choice = project.resolutions[c.id]?.choice
    if (choice === "prefer_primary") {
      suppressedKeys.add(c.secondary.key)
      conflictLines.push(
        `- [已裁决] ${c.summary} -> 本次采用「${c.primary.label}」（${c.primary.source}），暂不采用「${c.secondary.label}」（${c.secondary.source}）。`
      )
    } else if (choice === "prefer_secondary") {
      suppressedKeys.add(c.primary.key)
      conflictLines.push(
        `- [已裁决 · 项目覆盖] ${c.summary} -> 本次改用「${c.secondary.label}」（${c.secondary.source}），仅作用于本项目，不改写长期偏好。`
      )
    } else if (choice === "project_exception") {
      suppressedKeys.add(c.primary.key)
      suppressedKeys.add(c.secondary.key)
      conflictLines.push(
        `- [项目例外] ${c.summary} -> 将「${c.primary.label}」限定在局部主视觉/封面，其余区域保持中性克制（不改变个人档案）。`
      )
    } else {
      unresolvedCount++
      conflictLines.push(
        `- [待裁决 · 默认按优先级] ${c.summary} -> 暂按优先规则参考「${c.primary.label}」（${c.primary.source}）；建议在创作室左侧确认最终取舍。`
      )
      suppressedKeys.add(c.secondary.key)
    }
  }

  const activeSignals = inputs.signals.filter((s) => {
    const k = `${s.axis}/${s.tag}:${s.polarity}`
    return !suppressedKeys.has(k)
  })
  const preferSignals = activeSignals.filter((s) => s.polarity === "prefer")
  const avoidSignals = activeSignals.filter((s) => s.polarity === "avoid")
  const crossMediumCount = activeSignals.filter((s) => !s.sameMedium).length

  const hasPrefer = (axis: Exclude<Feature, "medium" | "mood">, tag: string) =>
    preferSignals.some((s) => s.axis === axis && s.tag === tag)
  const findAxisPrefer = (axis: Exclude<Feature, "medium" | "mood">) =>
    preferSignals.filter((s) => s.axis === axis)

  const shapePrefs = findAxisPrefer("shape")
  const texturePrefs = findAxisPrefer("texture")
  const densityPrefs = findAxisPrefer("density")
  const typePrefs = findAxisPrefer("typography")
  const compPrefs = findAxisPrefer("composition")
  const colorPrefs = findAxisPrefer("color")
  const lightPrefs = findAxisPrefer("light")

  const directRules = preferSignals.filter((s) => s.sameMedium)
  const crossRules = preferSignals.filter((s) => !s.sameMedium)

  // 视觉方向
  const visualBullets: string[] = []
  if (isWeb) {
    visualBullets.push(
      project.intensity === "restrained"
        ? "- 主视觉框架：采用单幅视觉焦点引入「" + title + "」，正文阅读区域保持高可读性与克制留白。"
        : project.intensity === "balanced"
        ? "- 主视觉框架：由强识别度的首屏主视觉建立调性，并在重点卡片与分段标题延续同类视觉语言。"
        : "- 主视觉框架：全屏式强风格叙事，将标志性的造型与色彩语言放大贯穿页首、分隔与交互细节。"
    )
  } else {
    visualBullets.push(
      project.intensity === "restrained"
        ? "- 画面主次：突出单一主题焦点与清晰负空间，克制装饰元素的数量与占比。"
        : project.intensity === "balanced"
        ? "- 画面主次：建立鲜明的主形象与层次对比，兼顾远观辨识度与近看细节。"
        : "- 画面主次：大胆强化视觉张力与核心形态特征，营造高记忆点的海报主画面。"
    )
  }
  if (directRules.length) {
    visualBullets.push(
      `- 直接适用规则（同媒介 · ${MEDIUM_LABELS[project.medium]}）：` +
        directRules.slice(0, 4).map((s) => `「${tagZh(s.axis, s.tag)}」（${s.sourceLabel}）`).join("、") +
        "。"
    )
  }
  if (crossRules.length) {
    visualBullets.push(
      `- 跨媒介推断（待验证）：` +
        crossRules.slice(0, 4).map((s) => `「${tagZh(s.axis, s.tag)}」（源自${mediumName(s.medium)} · ${s.sourceLabel}）`).join("、") +
        "——建议先小范围试做并核对效果。"
    )
  }
  const confirmed = preferSignals.filter(s => s.sourceKind === "calibration")
  for (const cal of [...inputs.calibrationSummaries, ...confirmed].slice(0, 3)) {
    visualBullets.push(`- 校准取舍依据：${cal.text}${cal.sameMedium ? "" : "（跨媒介推断，待验证）"}`)
  }
  for (const n of inputs.customNotes.slice(0, 3)) {
    visualBullets.push(`- 用户补充说明（原文保留）：「${n.text}」${n.sameMedium ? "" : "（跨媒介背景）"}`)
  }

  // 色彩角色
  const paletteList = inputs.palette
  const bgHex = paletteList[0] ?? "#FAF9F5"
  // 从深浅两种文字色中选对比度更高的一种。
  const [red, green, blue] = [1, 3, 5].map(i => {
    const v = parseInt(bgHex.slice(i, i + 2), 16) / 255
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
  })
  const luminance = red * 0.2126 + green * 0.7152 + blue * 0.0722
  const inkHex = luminance < 0.179 ? "#FFFFFF" : luminance < 0.27 ? "#000000" : "#26251F"
  const accentHex = paletteList.find((c) => c !== bgHex) ?? "#B64325"
  const auxHexes = paletteList.slice(2, 4)
  const colorTempHint = colorPrefs.length
    ? `优先参考${colorPrefs.map((s) => `「${tagZh("color", s.tag)}」${s.sameMedium ? "" : "（跨媒介推断，待验证）"}`).join("、")}的色彩关系。`
    : "以中性纸感底色配合单一稳重强调色保持克制。"
  const accentRatio =
    project.intensity === "restrained"
      ? "强调色控制在 5%–10% 以内，仅用于关键链接、状态标记或主视觉点睛。"
      : project.intensity === "balanced"
      ? "强调色约占 10%–18%，用于标题引导、关键行动按钮与主视觉焦点。"
      : "强调色可占 20%–30%，配合高对比主视觉色块强化情绪氛围。"

  // 排版与构图
  const layoutBullets: string[] = []
  if (shapePrefs.length) {
    const s = shapePrefs[0]
    const crossMark = s.sameMedium ? "" : "（跨媒介推断，待验证）"
    if (s.tag === "organic") {
      layoutBullets.push(
        isWeb
          ? `- 造型语言：封面插图、分割线或卡片角标可尝试自然弯曲的有机曲线${crossMark}，正文容器仍维持正交对齐以利阅读。`
          : `- 造型语言：主体与辅助图形优先采用有机曲线、流动轮廓或手绘边缘${crossMark}，避免僵硬几何拼贴。`
      )
    } else if (s.tag === "angular") {
      layoutBullets.push(
        isWeb
          ? `- 造型语言：以直边几何网格、锐利分隔线与规整卡片秩序组织版面${crossMark}。`
          : `- 造型语言：采用明确直边几何切分、棱角结构与清晰网格建立视觉力度${crossMark}。`
      )
    } else {
      layoutBullets.push(`- 造型语言：遵循「${tagZh("shape", s.tag)}」造型线索${crossMark}。`)
    }
  } else {
    layoutBullets.push(
      isWeb ? "- 造型语言：保持清晰可读的栏位比例，避免与正文阅读无关的复杂轮廓装饰。" : "- 造型语言：建立主图形与标题的明确对比关系。"
    )
  }

  if (compPrefs.length || densityPrefs.length) {
    const cList = [...compPrefs, ...densityPrefs]
    layoutBullets.push(
      `- 构图与密度：` +
        cList
          .slice(0, 3)
          .map((s) => `偏向「${tagZh(s.axis, s.tag)}」${s.sameMedium ? "" : "（跨媒介推断，待验证）"}`)
          .join("，") +
        "。"
    )
  } else {
    layoutBullets.push(
      isWeb
        ? "- 构图与密度：采用编辑部式留白与清晰层次，单行正文保持适中行宽（约 60–72 字符）。"
        : "- 构图与密度：确保四分之三留白或主次落差，使远距离信息层级一目了然。"
    )
  }

  if (typePrefs.length) {
    layoutBullets.push(
      `- 字体层级：` +
        typePrefs
          .slice(0, 2)
          .map((s) => `参考「${tagZh("typography", s.tag)}」${s.sameMedium ? "" : "（跨媒介推断，待验证）"}`)
          .join("、") +
        "。"
    )
  } else {
    layoutBullets.push("- 字体层级：展示标题选用具人文感衬线体，正文与元信息采用高清晰无衬线体。")
  }

  // 图像与质感
  const imageBullets: string[] = []
  const usesPaperOrRough = hasPrefer("texture", "paper") || hasPrefer("texture", "rough") || hasPrefer("texture", "grain")
  const paperRule = texturePrefs.find((s) => s.tag === "paper" || s.tag === "rough" || s.tag === "grain")
  if (usesPaperOrRough && paperRule) {
    const crossMark = paperRule.sameMedium ? "" : "（跨媒介推断，待验证）"
    if (isWeb) {
      imageBullets.push(
        project.intensity === "restrained"
          ? `- 表面质感：仅在封面图、海报缩略卡片或页头纹理叠加低对比「${tagZh("texture", paperRule.tag)}」${crossMark}，正文阅读区保持纯色干净底面，确保文字不发糊。`
          : project.intensity === "balanced"
          ? `- 表面质感：在封面图与专题引语卡片保留适度「${tagZh("texture", paperRule.tag)}」触感${crossMark}，正文交互控件维持清晰边界。`
          : `- 表面质感：将细腻「${tagZh("texture", paperRule.tag)}」作为整站统一纸面基底与视觉卡片印迹${crossMark}，检查叠加纹理后正文与背景的对比度。`
      )
    } else {
      imageBullets.push(
        `- 表面质感：印面与主图保留可感知的「${tagZh("texture", paperRule.tag)}」颗粒与印刷触感${crossMark}，同时保证小号说明文字边缘锐利可读。`
      )
    }
  } else if (texturePrefs.length) {
    const t = texturePrefs[0]
    imageBullets.push(`- 表面质感：延续「${tagZh("texture", t.tag)}」质感倾向${t.sameMedium ? "" : "（跨媒介推断，待验证）"}。`)
  } else {
    imageBullets.push("- 表面质感：图像与底面分层清晰，避免低分辨率噪点或虚假高光。")
  }

  if (lightPrefs.length) {
    const l = lightPrefs[0]
    imageBullets.push(`- 光影氛围：偏向「${tagZh("light", l.tag)}」光影处理${l.sameMedium ? "" : "（跨媒介推断，待验证）"}。`)
  }

  // 避免项（含已回避信号 + 冲突淘汰项 + 风格卡避免规则）
  const avoidBullets: string[] = []
  for (const s of avoidSignals) {
    avoidBullets.push(`- ${formatScopedRule(s)}`)
  }
  for (const rule of inputs.cardAvoidRules) {
    avoidBullets.push(`- ${rule.text}（来源：风格卡「${rule.source}」${rule.sameMedium ? "" : " · 跨媒介推断"}）`)
  }
  for (const c of conflicts) {
    const choice = project.resolutions[c.id]?.choice
    if (choice === "prefer_secondary") {
      avoidBullets.push(`- 本项目暂不采用「${c.primary.label}」（已在冲突裁决中替换为「${c.secondary.label}」）。`)
    } else if (!choice || choice === "prefer_primary") {
      avoidBullets.push(`- 本项目暂不采用「${c.secondary.label}」（冲突裁决中让位于更高优先级的「${c.primary.label}」）。`)
    }
  }
  if (!avoidBullets.length) {
    avoidBullets.push("- 避免用无意义的装饰图形遮挡主标题或削弱正文对比度。")
    avoidBullets.push("- 避免在同一版面同时堆叠过多相互抵触的高饱和颜色与字体。")
  }
  if (inputs.rejectedCount > 0) {
    avoidBullets.push(`- 隐私与准确性约束：用户档案中另有 ${inputs.rejectedCount} 条已拒绝/暂存的模型推断，已严格排除在喜好之外。`)
  }

  // 验收条件
  const acceptanceBullets = isWeb
    ? [
        "- 在桌面端（1280px）与移动端（390px）宽度下都能完整阅读标题与正文，无横向滚动条溢出。",
        "- 正文与背景对比度充足，正文区域不受背景纹理或装饰图形干扰。",
        "- 所有风格特征均有对应设计落点，无未经标注直接照搬的跨媒介假设。",
      ]
    : [
        "- 缩略预览至四分之一尺寸时，主视觉主题、主标题与核心层级仍能瞬间辨认。",
        "- 印刷质感、造型语言与色彩分配符合当前应用程度（「" + intensityInfo.title + "」），无冗余装饰元素。",
      ]
  if (usesPaperOrRough) {
    acceptanceBullets.push("- 实机检查纸纹/颗粒叠加后，小字号说明、按钮与卡片标题依然边缘清晰、可读无阻。")
  }

  // 来源卡片清单
  const sourceLines: string[] = []
  if (inputs.selectedCards.length) {
    for (const card of inputs.selectedCards) {
      const originNotice = hasOriginalEvidence(card) ? "含原图关联" : "无本地原图 · 仅参考卡片结论"
      sourceLines.push(
        `- 风格卡 \`${card.meta.id}\`（${card.meta.title} · ${STYLE_CARD_KINDS[card.meta.kind]} · 证据 ${card.meta.evidence.analyzed}/${card.meta.evidence.total} · 置信度 ${card.meta.confidence} · ${originNotice}）`
      )
    }
  } else {
    sourceLines.push("- 未引用外部或本地风格卡（仅依据个人已确认偏好与项目设定生成）。")
  }
  sourceLines.push(
    `- 个人档案来源：已引用已确认品味与校准信号共 ${activeSignals.filter((s) => s.sourceKind !== "card").length} 条（已隔离工程样本历史、已拒绝推断及「只是相对更好」临时排序）。`
  )
  sourceLines.push(
    "- 生成引擎：TasteOS 本地确定性简报引擎 v2（M4） · 默认排除私人原图、本地绝对路径与完整收藏清单。"
  )

  const markdown = [
    `# ${title}`,
    `## 项目目标\n- 目标载体：${MEDIUM_LABELS[project.medium]}（应用程度：${intensityInfo.title} — ${intensityInfo.hint}）\n- 项目任务：${
      isWeb
        ? `为「${title}」构建一套结构清晰、富有视觉辨识度且适合持续阅读的网页界面与视觉规范。`
        : `为「${title}」创作一张主体明确、层级清晰、富有质感与记忆点的平面海报。`
    }${project.notes.trim() ? `\n- 项目补充 / 临时例外（仅作用于本次简报）：${project.notes.trim()}` : ""}`,
    `## 视觉方向\n${visualBullets.join("\n")}`,
    `## 色彩角色\n- 色彩策略：${colorTempHint}${accentRatio}\n- 主背景色（纸面/基底）：\`${bgHex}\`（建议占 65% 以上画面留白）\n- 文字主墨色：\`${inkHex}\`（确保标题与长文阅读清晰对比）\n- 主题强调色：\`${accentHex}\`${
      auxHexes.length ? `\n- 辅助陪衬色：${auxHexes.map((c) => `\`${c}\``).join("、")}` : ""
    }`,
    `## 排版与构图\n${layoutBullets.join("\n")}`,
    `## 图像与质感\n${imageBullets.join("\n")}`,
    `## 避免项\n${avoidBullets.join("\n")}`,
    `## 冲突裁决与项目例外\n${
      conflictLines.length ? conflictLines.join("\n") : "- 当前已选风格卡与个人偏好之间未检测到明确互斥冲突。"
    }`,
    `## 验收条件\n${acceptanceBullets.join("\n")}`,
    `## 来源与交接说明\n${sourceLines.join("\n")}`,
  ].join("\n\n") + "\n"

  const privacyIssues = auditBriefPrivacy(markdown, context.works)

  return {
    markdown,
    conflicts,
    unresolvedCount,
    crossMediumCount,
    usedCardIds: inputs.selectedCards.map((c) => c.meta.id),
    rejectedCount: inputs.rejectedCount,
    privacyIssues,
  }
}
