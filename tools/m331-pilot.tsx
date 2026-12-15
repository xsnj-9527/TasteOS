import { useEffect, useMemo, useState } from "react"
import { createRoot } from "react-dom/client"
import { ChevronLeft, ChevronRight, Download, Maximize2, RotateCcw, ZoomIn } from "lucide-react"
import { Modal } from "../src/Modal"
import "../src/style.css"
import "./m331-pilot.css"

type Side = {
  id: string
  side: "a" | "b"
  file: string
  tag: string
  tagLabel: string
  caption: string
  width: number
  height: number
  bytes: number
  sha256: string
  dataUri: string
}

type PendingB = {
  side: "b"
  tag: string
  tagLabel: string
  spec: string
  reason: string
}

type Group = {
  id: string
  order: number
  status: "ready" | "pending-b"
  category: string
  taxonomyMedium: string
  compatMedium: string
  axis: string
  axisLabel: string
  contrastTags: [string, string]
  contrastLabels: [string, string]
  title: string
  controlledVariables: string
  designIntent: string
  source: string
  items: Side[]
  pendingB?: PendingB
}

type Payload = {
  version: string
  generatedAt: string
  storageKey: string
  groups: Group[]
}

type Verdict = "pass" | "tweak" | "redo"
type ReviewEntry = {
  verdict?: Verdict
  issues: string[]
  note: string
  updatedAt: string
}
type ReviewMap = Record<string, ReviewEntry>

const verdictLabels: Record<Verdict, string> = {
  pass: "通过",
  tweak: "需微调",
  redo: "重做",
}

const issueOptions = [
  "单图完成度不够",
  "两侧质量失衡",
  "目标差异不够明显",
  "非目标变量跑偏",
  "文字或细节瑕疵",
]

const categories = ["全部", "平面海报", "网页设计", "品牌包装", "摄影"]

function readReviews(storageKey: string): ReviewMap {
  try {
    const raw = localStorage.getItem(storageKey)
    return raw ? JSON.parse(raw) : {}
  } catch {
    return {}
  }
}

function downloadJson(name: string, payload: unknown) {
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" })
  const url = URL.createObjectURL(blob)
  const link = document.createElement("a")
  link.href = url
  link.download = name
  document.body.append(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function PilotGallery() {
  const payload = useMemo<Payload>(
    () => JSON.parse(document.getElementById("pilot-data")!.textContent!),
    [],
  )
  const [category, setCategory] = useState("全部")
  const [reviews, setReviews] = useState<ReviewMap>(() => readReviews(payload.storageKey))
  const [lightbox, setLightbox] = useState<{ groupId: string; index: number } | null>(null)
  const [actualSize, setActualSize] = useState(false)
  const [notice, setNotice] = useState("")

  useEffect(() => {
    try {
      localStorage.setItem(payload.storageKey, JSON.stringify(reviews))
    } catch {
      setNotice("浏览器本地存储不可用，刷新后将无法保留验收意见。")
    }
  }, [payload.storageKey, reviews])

  const shown = useMemo(
    () => payload.groups.filter((g) => category === "全部" || g.category === category),
    [payload.groups, category],
  )

  const counts = useMemo(() => {
    const stats = {
      pass: 0,
      tweak: 0,
      redo: 0,
      pending: 0,
      readyGroups: 0,
      pendingBGroups: 0,
      images: 0,
    }
    for (const g of payload.groups) {
      stats.images += g.items.length
      if (g.status === "ready") stats.readyGroups++
      else stats.pendingBGroups++
      const v = reviews[g.id]?.verdict
      if (v) stats[v]++
      else stats.pending++
    }
    return stats
  }, [payload.groups, reviews])

  const activeGroup = lightbox ? payload.groups.find((g) => g.id === lightbox.groupId) : undefined
  const activeSide = activeGroup && lightbox ? activeGroup.items[lightbox.index] : undefined
  const canSwitchPair = !!activeGroup && activeGroup.items.length > 1

  useEffect(() => {
    if (!lightbox || !canSwitchPair) return
    function onKey(e: KeyboardEvent) {
      if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
        e.preventDefault()
        setLightbox((cur) => (cur ? { ...cur, index: cur.index === 0 ? 1 : 0 } : null))
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [lightbox, canSwitchPair])

  function updateReview(groupId: string, patch: Partial<ReviewEntry>) {
    setNotice("")
    setReviews((prev) => {
      const current = prev[groupId] ?? { issues: [], note: "", updatedAt: "" }
      const next: ReviewEntry = {
        ...current,
        ...patch,
        updatedAt: new Date().toISOString(),
      }
      if (!next.verdict && next.issues.length === 0 && !next.note.trim()) {
        const copy = { ...prev }
        delete copy[groupId]
        return copy
      }
      return { ...prev, [groupId]: next }
    })
  }

  function toggleIssue(groupId: string, label: string) {
    const current = reviews[groupId]?.issues ?? []
    const issues = current.includes(label)
      ? current.filter((x) => x !== label)
      : [...current, label]
    updateReview(groupId, { issues })
  }

  function exportFeedback() {
    const result = {
      version: payload.version,
      exportedAt: new Date().toISOString(),
      summary: counts,
      groups: payload.groups.map((g) => ({
        id: g.id,
        status: g.status,
        category: g.category,
        axis: g.axis,
        contrast: g.contrastTags,
        verdict: reviews[g.id]?.verdict ?? null,
        issues: reviews[g.id]?.issues ?? [],
        note: reviews[g.id]?.note ?? "",
        files: g.items.map((item) => ({
          id: item.id,
          file: item.file,
          tag: item.tag,
          sha256: item.sha256,
        })),
      })),
    }
    downloadJson("m331-pilot-review.json", result)
    setNotice("已导出验收意见 JSON，可回传用于阶段二扩库或微调。")
  }

  function resetAll() {
    setReviews({})
    setNotice("已清空当前浏览器中的验收标记。")
  }

  return (
    <>
      <header>
        <div className="review-top">
          <strong>TasteOS</strong>
          <small>
            M3.3.1 首批精品对照预览画廊 · {payload.version} · 离线本地验收（不影响个人档案）
          </small>
        </div>
      </header>
      <main className="pilot">
        <section className="pilot-head">
          <div>
            <h1>
              首批精品对照样图<em>Pilot Gallery</em>
            </h1>
            <p>
              规划 {payload.groups.length} 组对照，覆盖平面海报、网页设计、品牌包装与摄影。当前已就位{" "}
              {counts.images} 张高清作品（已成对 {counts.readyGroups} 组 / 待补齐 B 面{" "}
              {counts.pendingBGroups} 组）。点击任意作品可放大至全屏对照细节。
            </p>
          </div>
          <div className="pilot-summary">
            <span className="pilot-badge">
              已成对 {counts.readyGroups} / 待补 B 面 {counts.pendingBGroups}
            </span>
            <span className="pilot-badge pass">通过 {counts.pass}</span>
            <span className="pilot-badge tweak">需微调 {counts.tweak}</span>
            <span className="pilot-badge redo">重做 {counts.redo}</span>
            <span className="pilot-badge">未评 {counts.pending}</span>
            <button className="primary" onClick={exportFeedback}>
              <Download /> 导出验收 JSON
            </button>
          </div>
        </section>

        <div className="pilot-toolbar">
          <div className="pilot-tabs" role="group" aria-label="按媒介方向筛选">
            {categories.map((cat) => {
              const count =
                cat === "全部"
                  ? payload.groups.length
                  : payload.groups.filter((g) => g.category === cat).length
              return (
                <button
                  key={cat}
                  aria-pressed={category === cat}
                  onClick={() => setCategory(cat)}
                >
                  {cat} ({count})
                </button>
              )
            })}
          </div>
          <div className="actions">
            {notice && <small role="status">{notice}</small>}
            {Object.keys(reviews).length > 0 && (
              <button className="quiet" onClick={resetAll}>
                <RotateCcw /> 清空标记
              </button>
            )}
          </div>
        </div>

        <section className="pilot-list">
          {shown.map((group) => {
            const entry = reviews[group.id]
            const verdict = entry?.verdict
            return (
              <article key={group.id} className="pilot-group" data-group={group.id}>
                <div className="pilot-group-head">
                  <div>
                    <small className="accent">
                      {String(group.order).padStart(2, "0")} · {group.category} / {group.axisLabel}（{group.contrastLabels[0]}{" "}
                      ↔ {group.contrastLabels[1]}）
                    </small>
                    <h2>{group.title}</h2>
                  </div>
                  <div className="pilot-meta">
                    <span className="pilot-badge">
                      {group.taxonomyMedium}/{group.axis}
                    </span>
                    {group.status === "pending-b" && (
                      <span className="pilot-badge pending-b">B 面待配额重置补齐</span>
                    )}
                    {verdict && (
                      <span className={`pilot-badge ${verdict}`}>{verdictLabels[verdict]}</span>
                    )}
                  </div>
                </div>
                <p className="pilot-control">
                  <strong>受控变量：</strong>
                  {group.controlledVariables}
                </p>

                <div className="pilot-pair">
                  {group.items.map((item, idx) => (
                    <div key={item.id} className="pilot-card">
                      <button
                        className="pilot-frame"
                        aria-label={`放大查看 ${item.id} ${item.tagLabel}`}
                        onClick={() => {
                          setActualSize(false)
                          setLightbox({ groupId: group.id, index: idx })
                        }}
                      >
                        <img src={item.dataUri} alt={`${group.title} - ${item.tagLabel}`} />
                        <span className="zoom-hint" aria-hidden="true">
                          <Maximize2 />
                        </span>
                      </button>
                      <div className="pilot-card-cap">
                        <strong>
                          {item.side.toUpperCase()} · {item.tagLabel}（{item.tag}）
                        </strong>
                        <small>
                          {item.width} × {item.height} · {(item.bytes / 1024).toFixed(0)} KB
                        </small>
                      </div>
                      <small>{item.caption}</small>
                    </div>
                  ))}
                  {group.status === "pending-b" && group.pendingB && (
                    <div className="pilot-card">
                      <div className="pilot-pending-card">
                        <small className="accent">
                          B · {group.pendingB.tagLabel}（{group.pendingB.tag}）· 待补齐
                        </small>
                        <h3>等待配额恢复后基于 A 图控变量生成</h3>
                        <p>{group.pendingB.spec}</p>
                        <small>{group.pendingB.reason}</small>
                      </div>
                    </div>
                  )}
                </div>

                <div className="pilot-review">
                  <div className="pilot-verdicts" role="group" aria-label={`${group.id} 验收结论`}>
                    <small>设计质量验收：</small>
                    {(["pass", "tweak", "redo"] as Verdict[]).map((v) => (
                      <button
                        key={v}
                        aria-pressed={verdict === v}
                        onClick={() =>
                          updateReview(group.id, { verdict: verdict === v ? undefined : v })
                        }
                      >
                        {verdictLabels[v]}
                      </button>
                    ))}
                  </div>
                  <div className="pilot-issues">
                    {issueOptions.map((label) => (
                      <label key={label}>
                        <input
                          type="checkbox"
                          checked={entry?.issues.includes(label) ?? false}
                          onChange={() => toggleIssue(group.id, label)}
                        />
                        {label}
                      </label>
                    ))}
                  </div>
                  <input
                    type="text"
                    maxLength={200}
                    aria-label={`${group.id} 验收备注`}
                    placeholder="补充具体修改建议或保留意见（仅保存在当前浏览器）"
                    value={entry?.note ?? ""}
                    onChange={(e) => updateReview(group.id, { note: e.target.value })}
                  />
                </div>
              </article>
            )
          })}
        </section>
      </main>

      {activeGroup && activeSide && lightbox && (
        <Modal
          title={`${activeGroup.title} · ${activeSide.side.toUpperCase()}`}
          large
          close={() => setLightbox(null)}
        >
          <div className="pilot-lightbox">
            <div className={`pilot-stage ${actualSize ? "actual" : ""}`}>
              <img src={activeSide.dataUri} alt={`${activeGroup.title} - ${activeSide.tagLabel}`} />
            </div>
            <div className="pilot-lightbar">
              <div>
                <strong>
                  {activeSide.id.toUpperCase()} · {activeSide.tagLabel}（{activeSide.tag}）
                </strong>
                <small className="block">
                  {activeGroup.category} · {activeSide.width} × {activeSide.height}
                  {canSwitchPair ? " · 使用 ← / → 在同组 A/B 之间切换" : ""}
                </small>
              </div>
              <div className="actions">
                <button
                  className="outline-btn"
                  aria-pressed={actualSize}
                  onClick={() => setActualSize((s) => !s)}
                >
                  <ZoomIn /> {actualSize ? "适应窗口" : "1:1 原尺寸"}
                </button>
                {canSwitchPair && (
                  <button
                    className="outline-btn"
                    onClick={() =>
                      setLightbox({ groupId: activeGroup.id, index: lightbox.index === 0 ? 1 : 0 })
                    }
                  >
                    {lightbox.index === 0 ? (
                      <>
                        切换至 B 图 <ChevronRight />
                      </>
                    ) : (
                      <>
                        <ChevronLeft /> 切换至 A 图
                      </>
                    )}
                  </button>
                )}
              </div>
            </div>
          </div>
        </Modal>
      )}
    </>
  )
}

createRoot(document.getElementById("root")!).render(<PilotGallery />)
