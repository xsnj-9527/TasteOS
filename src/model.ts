export const works = [
  { id: "poppy", title: "花卉标本", colors: ["#e9dcb9", "#ef5221", "#b4331b", "#282d21"],
    observation: "纸面上叠印着朱红花瓣，深色花茎弯曲生长，轮廓自由舒展。" },
  { id: "arcade", title: "午后拱门", colors: ["#efbe87", "#c77945", "#63402c", "#628d8e"],
    observation: "半圆拱门框住远处的海面，直线切开明暗，墙面保留着细碎的纸纹。" },
  { id: "mare", title: "日落海浪", colors: ["#e9dcba", "#de4121", "#194783", "#102f54"],
    observation: "圆形落日与成排的波纹形成重复的节奏，蓝色墨层里透出纸张的颗粒。" },
] as const
export type Work = typeof works[number]
export const answers = ["很准确", "部分正确", "和我想的不一样"] as const
export type Answer = typeof answers[number]
export type Preference = {
  answer: Answer
  paper: boolean
  geometry: boolean
  note: string
  time: string
}
export type Project = {
  title: string
  medium: "网页" | "海报"
  include: boolean
  edit?: { source: string, text: string }
  exported?: string
}
export type Demo = {
  version: 1
  history: Preference[]
  projects: Project[]
  active: number
}

export function initialDemo(): Demo {
  return {
    version: 1, history: [], active: 0,
    projects: [
      { title: "个人电影观后感网站", medium: "网页", include: true },
      { title: "夏日放映会海报", medium: "海报", include: true },
    ],
  }
}

export function parseDemo(raw: string): Demo {
  const data = JSON.parse(raw)
  if (data?.version !== 1 || !Array.isArray(data.history) ||
      !data.history.every((p: Preference) => answers.includes(p.answer) && typeof p.note === "string" &&
        typeof p.paper === "boolean" && typeof p.geometry === "boolean" && typeof p.time === "string") ||
      !Array.isArray(data.projects) || !Number.isInteger(data.active) || !data.projects[data.active] ||
      !data.projects.every((p: Project) => typeof p.title === "string" && ["网页","海报"].includes(p.medium) &&
        typeof p.include === "boolean" && (!p.edit || (typeof p.edit.text === "string" && typeof p.edit.source === "string")))) {
    throw new Error("示例档案格式无法识别，已保留原数据。")
  }
  return data
}

export function confirmTaste(answer: Answer, paper: boolean, geometry: boolean, note: string): Preference {
  const full = answer === answers[0]
  const partial = answer === answers[1]
  return { answer, paper: full || (partial && paper), geometry: full || (partial && geometry),
    note: note.trim(), time: new Date().toISOString() }
}

export function feedback(p?: Preference): string[] {
  if (!p) return []
  return [p.paper && "喜欢纸张质感", p.geometry && "喜欢规则造型", p.note].filter(Boolean) as string[]
}

export function generate(project: Project, current?: Preference): string {
  const p = project.include ? current : undefined
  const rules = feedback(p)
  const web = project.medium === "网页"
  const heading = web ? "网页应用建议（跨媒介推断，待验证）" : "海报应用建议（模板推断，待验证）"
  const texture = p?.paper
    ? web ? "仅给封面图叠加低对比纸纹，正文背景保持纯色。" : "在主图中保留细纸纹，文字边缘保持清晰。"
    : "主图与文字分层，保留清晰的明暗关系。"
  const shape = p?.geometry
    ? web ? "用规则的几何框组织封面与标题。" : "以规则几何轮廓组织主图。"
    : web ? "让标题、摘要和正文按阅读顺序排列。" : "用字号差异拉开标题与说明的层次。"
  // 自由文本只作为原话引用，避免将否定、例外或限定语误解为正向选择。
  const curve = p?.note === "海报更喜欢有机曲线" || p?.note === "海报更喜欢有机曲线。"
  const advice = curve
    ? web ? "可在封面试用有机曲线，先比较效果再决定是否沿用。" : "主图可用自然弯曲的轮廓引导视线。"
    : p?.note ? "对照上方补充意见逐项复核，保留原有的用途限定。" : ""
  return [
    "# " + project.title.trim(),
    "## 项目目标\n" + (web ? "设计一个围绕「" + project.title.trim() + "」的网页，方便读者浏览和深入阅读。" :
      "为「" + project.title.trim() + "」设计一张海报，让观众一眼认出主题。"),
    "## 已确认偏好（海报）\n" + (rules.length ? rules.map(rule => "- " + rule).join("\n") : "本项目未引用已确认偏好。"),
    "## " + heading,
    "- 视觉方向：" + (web ? "用单幅主视觉引入主题，正文区域保持克制。" : "突出一个主角，减少无关装饰。") +
    "\n- 色彩角色：浅色作底，深色承载文字，强调色只标记关键信息。" +
    "\n- 排版与构图：" + shape + advice +
    "\n- 图像与质感：" + texture +
    "\n- 避免项：避免让装饰遮挡标题或降低文字对比度。",
    "## 验收条件\n" + (web ? "- 在手机和桌面宽度下都能读清标题与正文，无横向溢出。" : "- 缩小至四分之一后，标题和主题仍能辨认。") +
      (p?.paper ? "\n- 检查纸纹不会干扰文字阅读。" : ""),
    "---\n由 TasteOS 本地固定模板 v1 生成 · 示例收藏" +
      (rules.length ? " · 来源卡 sample-print-v1（用户确认）" : " · 未引用风格卡"),
  ].join("\n\n") + "\n"
}

export function preview(project: Project, current?: Preference) {
  const source = generate(project, current)
  const stale = !!project.edit && project.edit.source !== source
  return { source, stale, text: project.edit?.text ?? source }
}
