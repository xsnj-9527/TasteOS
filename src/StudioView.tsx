import { useEffect, useMemo, useRef, useState } from "react"
import { invoke } from "@tauri-apps/api/core"
import { AlertTriangle, Copy, Download, FolderInput, Layers, Plus, RotateCcw, Trash2 } from "lucide-react"
import { Modal } from "./Modal"
import { exportBrief } from "./storage"
import type { Piece } from "./collection"
import type { Saved, Source } from "./taste"
import type { Round } from "./refine"
import type { StyleCardRecord } from "./styleCard"
import {
  auditBriefPrivacy,
  createStudioProject,
  generateBrief,
  INTENSITY_LABELS,
  MEDIUM_LABELS,
  type ApplyIntensity,
  type ConflictChoice,
  type StudioMedium,
  type StudioProject,
} from "./studio"
import { StyleCards } from "./StyleCards"
import "./studio.css"

type StudioData = {
  history: Source[]
  saved: Saved[]
  rounds: Round[]
  cards: StyleCardRecord[]
  projects: StudioProject[]
}

export function Studio({ items, back }: { items: Piece[]; back: () => void }) {
  const [data, setData] = useState<StudioData | null>(null)
  const [loadError, setLoadError] = useState("")

  useEffect(() => {
    let active = true
    Promise.all([
      invoke<[Source[], Saved[]]>("taste_entries"),
      invoke<Round[]>("read_rounds"),
      invoke<StyleCardRecord[]>("read_style_cards"),
      invoke<StudioProject[]>("read_studio_projects"),
    ])
      .then(([[history, saved], rounds, cards, projects]) => {
        if (!active) return
        const normalized = projects.length ? projects : [createStudioProject()]
        setData({ history, saved, rounds, cards, projects: normalized })
      })
      .catch((e) => {
        if (active) setLoadError(String(e))
      })
    return () => {
      active = false
    }
  }, [])

  if (!data) {
    return (
      <div className="empty">
        {loadError ? <p role="alert">{loadError}</p> : "正在加载个人品味、校准记录与风格卡…"}
        <button className="quiet" onClick={back}>
          回到收藏
        </button>
      </div>
    )
  }

  return <StudioWorkspace works={items} initial={data} />
}

function StudioWorkspace({ works, initial }: { works: Piece[]; initial: StudioData }) {
  const [cards, setCards] = useState<StyleCardRecord[]>(initial.cards)
  const [projects, setProjects] = useState<StudioProject[]>(initial.projects)
  const [activeId, setActiveId] = useState<string>(initial.projects[0].id)
  const [tab, setTab] = useState<"brief" | "cards">("brief")
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState("")
  const [error, setError] = useState("")
  const [resetOpen, setResetOpen] = useState(false)
  const [deleteOpen, setDeleteOpen] = useState(false)

  const queue = useRef(Promise.resolve())
  const latest = useRef(0)

  const project = useMemo(
    () => projects.find((p) => p.id === activeId) ?? projects[0],
    [projects, activeId]
  )

  const brief = useMemo(
    () =>
      generateBrief(project, {
        works,
        saved: initial.saved,
        rounds: initial.rounds,
        cards,
      }),
    [project, works, initial.saved, initial.rounds, cards]
  )

  const stale = Boolean(project.edit && project.edit.source !== brief.markdown)
  const text = project.edit?.text ?? brief.markdown
  const privacyIssues = auditBriefPrivacy(text, works)
  const disabled = busy || privacyIssues.length > 0 || stale || !project.title.trim() || !text.trim()

  function persistProject(next: StudioProject) {
    setMessage("")
    const updated: StudioProject = { ...next, updated: Date.now() }
    setProjects((all) => {
      const exists = all.some((p) => p.id === updated.id)
      return exists ? all.map((p) => (p.id === updated.id ? updated : p)) : [updated, ...all]
    })
    const seq = ++latest.current
    queue.current = queue.current
      .then(() => invoke<StudioProject[]>("save_studio_project", { id: updated.id, data: updated }))
      .then(() => {
        if (seq === latest.current) setError("")
      })
      .catch((e) => {
        if (seq === latest.current) setError(String(e))
      })
  }

  function change(patch: Partial<StudioProject>) {
    persistProject({ ...project, ...patch })
  }

  function toggleCard(cardId: string) {
    const exists = project.cardIds.includes(cardId)
    change({
      cardIds: exists ? project.cardIds.filter((id) => id !== cardId) : [...project.cardIds, cardId],
    })
  }

  async function saveCard(card: StyleCardRecord) {
    const nextCards = await invoke<StyleCardRecord[]>("save_style_card", { id: card.meta.id, data: card })
    setCards(nextCards)
  }

  async function deleteCard(id: string) {
    await queue.current
    const nextCards = await invoke<StyleCardRecord[]>("delete_style_card", { id })
    setCards(nextCards)
    setProjects(all => all.map(p => ({ ...p, cardIds: p.cardIds.filter(c => c !== id) })))
  }

  function createNewProject() {
    const seq = projects.length + 1
    const next = createStudioProject({ title: `新创作项目 ${seq}`, medium: "web", intensity: "restrained" })
    setActiveId(next.id)
    setTab("brief")
    persistProject(next)
  }

  async function confirmDeleteProject() {
    if (projects.length <= 1) return
    const targetId = project.id
    setDeleteOpen(false)
    setBusy(true)
    try {
      await queue.current
      const remaining = await invoke<StudioProject[]>("delete_studio_project", { id: targetId })
      const nextList = remaining.length ? remaining : [createStudioProject()]
      setProjects(nextList)
      setActiveId(nextList[0].id)
      setMessage("已删除当前项目")
    } catch (e) {
      setError(String(e))
    } finally {
      setBusy(false)
    }
  }

  async function output(copy: boolean) {
    if (disabled) return
    setBusy(true)
    setMessage("")
    try {
      if (copy) {
        await navigator.clipboard.writeText(text)
        setMessage("已复制 Markdown")
      } else if (await exportBrief(text)) {
        change({ exported: new Date().toISOString() })
        setMessage("已导出简报")
      } else {
        setMessage("已取消保存，草稿已保留")
      }
    } catch (e) {
      setMessage((copy ? "复制失败" : "保存失败") + "，草稿已保留。 " + String(e))
    } finally {
      setBusy(false)
    }
  }

  const activeCardSet = new Set(project.cardIds)

  return (
    <div className="m4-studio">
      <div className="title-row">
        <h1>
          创作室<em>Studio</em>
        </h1>
        <div className="actions">
          <div className="m4-tabs" role="tablist" aria-label="创作室功能切换">
            <button aria-pressed={tab === "brief"} onClick={() => setTab("brief")}>
              设计简报
            </button>
            <button aria-pressed={tab === "cards"} onClick={() => setTab("cards")}>
              风格卡库 · {cards.length}
            </button>
          </div>
          <button className="outline-btn" disabled={busy} onClick={createNewProject}>
            <Plus />
            新建项目
          </button>
        </div>
      </div>

      {error && (
        <div role="alert" className="mb-4">
          {error}{" "}
          <button type="button" onClick={() => setError("")}>
            关闭
          </button>
        </div>
      )}

      {tab === "cards" ? (
        <StyleCards
          cards={cards}
          saved={initial.saved}
          history={initial.history}
          rounds={initial.rounds}
          works={works}
          selectedIds={project.cardIds}
          busy={busy}
          onToggleCard={toggleCard}
          onSaveCard={saveCard}
          onDeleteCard={deleteCard}
          onOpenStudio={() => setTab("brief")}
        />
      ) : (
        <div className="m4-grid">
          <fieldset className="m4-panel" disabled={busy}>
            <div className="flex gap-2 items-end">
              <label className="field flex-1">
                当前项目
                <select value={project.id} onChange={(e) => setActiveId(e.target.value)}>
                  {projects.map((p, idx) => (
                    <option key={p.id} value={p.id}>
                      {idx + 1}　{p.title || "未命名项目"}
                    </option>
                  ))}
                </select>
              </label>
              {projects.length > 1 && (
                <button
                  type="button"
                  className="icon"
                  aria-label="删除当前项目"
                  title="删除当前项目"
                  onClick={() => setDeleteOpen(true)}
                >
                  <Trash2 />
                </button>
              )}
            </div>

            <label className="field">
              项目目标
              <input
                maxLength={160}
                placeholder="例如：个人电影观后感网站"
                value={project.title}
                onChange={(e) => change({ title: e.target.value })}
              />
            </label>

            <div>
              <small className="block mb-2">目标媒介</small>
              <div className="m4-seg">
                {(Object.keys(MEDIUM_LABELS) as StudioMedium[]).map((m) => (
                  <button
                    key={m}
                    type="button"
                    className="outline-btn"
                    aria-pressed={project.medium === m}
                    onClick={() => change({ medium: m })}
                  >
                    {MEDIUM_LABELS[m]}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <small className="block mb-2">应用程度 · {INTENSITY_LABELS[project.intensity].title}</small>
              <div className="m4-seg">
                {(Object.keys(INTENSITY_LABELS) as ApplyIntensity[]).map((level) => (
                  <button
                    key={level}
                    type="button"
                    className="outline-btn"
                    aria-pressed={project.intensity === level}
                    onClick={() => change({ intensity: level })}
                  >
                    {INTENSITY_LABELS[level].title}
                  </button>
                ))}
              </div>
              <small className="block mt-1">{INTENSITY_LABELS[project.intensity].hint}</small>
            </div>

            <label className="field">
              项目补充 / 临时例外（仅作用于本次简报）
              <textarea
                rows={2}
                style={{ minHeight: 70, height: 70, padding: "10px 12px", fontFamily: "inherit" }}
                placeholder="例如：正文保持纯白无纸纹，仅在封面试用曲线。"
                maxLength={320}
                value={project.notes}
                onChange={(e) => change({ notes: e.target.value })}
              />
            </label>

            <div className="m4-block">
              <div className="flex items-center justify-between">
                <strong>偏好来源与风格卡</strong>
                <button type="button" className="quiet" onClick={() => setTab("cards")}>
                  <FolderInput />
                  管理 / 导入旧卡
                </button>
              </div>
              <label>
                <input
                  type="checkbox"
                  checked={project.includeTaste}
                  onChange={(e) => change({ includeTaste: e.target.checked })}
                />
                引用已确认的个人品味（排除已拒绝与暂存项）
              </label>
              <label>
                <input
                  type="checkbox"
                  checked={project.includeCalibration}
                  onChange={(e) => change({ includeCalibration: e.target.checked })}
                />
                引用已确认的偏好校准取舍（隔离工程样本）
              </label>

              {cards.length ? (
                <div className="m4-pick-list" aria-label="选用风格卡">
                  {cards.map((card) => (
                    <label key={card.meta.id} className="m4-pick">
                      <input
                        type="checkbox"
                        checked={activeCardSet.has(card.meta.id)}
                        onChange={() => toggleCard(card.meta.id)}
                      />
                      <span>
                        <strong>{card.meta.title}</strong>
                        <small>
                          {card.meta.id} · 证据 {card.meta.evidence.analyzed}/{card.meta.evidence.total} ·{" "}
                          {card.meta.confidence}
                        </small>
                      </span>
                    </label>
                  ))}
                </div>
              ) : (
                <small>尚未导入兼容风格卡，可前往风格卡库导入 `.md` 或从个人品味新建。</small>
              )}
            </div>

            {brief.conflicts.length > 0 && (
              <div className="m4-block" aria-label="规则冲突裁决">
                <strong>规则冲突裁决 · {brief.conflicts.length} 项</strong>
                <small>优先顺序：同媒介项目限定偏好 ＞ 同媒介长期偏好 ＞ 跨媒介推断 ＞ 风格卡。</small>
                {brief.conflicts.map((conflict) => {
                  const chosen = project.resolutions[conflict.id]?.choice
                  return (
                    <div key={conflict.id} className="m4-conflict" data-conflict-id={conflict.id}>
                      <strong>{conflict.summary}</strong>
                      <small>{conflict.priorityHint}</small>
                      {conflict.options.map((opt) => (
                        <label key={opt.value}>
                          <input
                            type="radio"
                            name={`conflict-${conflict.id}`}
                            checked={chosen === opt.value}
                            onChange={() =>
                              change({
                                resolutions: {
                                  ...project.resolutions,
                                  [conflict.id]: { choice: opt.value },
                                },
                              })
                            }
                          />
                          <span>{opt.label}</span>
                        </label>
                      ))}
                    </div>
                  )
                })}
              </div>
            )}
          </fieldset>

          <section className="editor">
            <div className="m4-editor-head">
              <strong>DESIGN.md</strong>
              <span className="m4-badge">
                <Layers size={14} />
                已选 {brief.usedCardIds.length} 张风格卡
              </span>
              {brief.crossMediumCount > 0 && (
                <span className="m4-badge warn">含 {brief.crossMediumCount} 项跨媒介推断（待验证）</span>
              )}
              {brief.unresolvedCount > 0 && (
                <span className="m4-badge warn">{brief.unresolvedCount} 项冲突待确认</span>
              )}
              {project.edit && (
                <button type="button" className="quiet ml-auto" disabled={busy} onClick={() => setResetOpen(true)}>
                  <RotateCcw />
                  重新生成
                </button>
              )}
            </div>

            {stale && (
              <div role="alert">
                项目设定、风格卡选择或偏好来源已更改。下方保留你的手动修改，请点击「重新生成」同步后再导出。
              </div>
            )}

            {privacyIssues.length > 0 && (
              <div role="alert" className="flex items-center gap-2">
                <AlertTriangle size={18} />
                <span>请移除以下内容后再复制或保存。{privacyIssues.join("；")}</span>
              </div>
            )}

            <textarea
              aria-label="创作简报 Markdown"
              className="m4-textarea"
              spellCheck={false}
              value={text}
              readOnly={busy || stale}
              onChange={(e) =>
                change({
                  edit: e.target.value === brief.markdown ? undefined : { source: brief.markdown, text: e.target.value },
                })
              }
            />

            <div className="actions justify-end">
              <button className="outline-btn" disabled={disabled} onClick={() => void output(true)}>
                <Copy />
                复制 Markdown
              </button>
              <button className="primary" disabled={disabled} onClick={() => void output(false)}>
                <Download />
                保存 DESIGN.md
              </button>
            </div>
            <p role="status">{!project.title.trim() ? "请填写项目目标" : message}</p>
          </section>
        </div>
      )}

      {resetOpen && (
        <Modal title="重新生成简报" close={() => setResetOpen(false)}>
          <h2>重新生成创作简报？</h2>
          <p>将按当前项目设置、已确认偏好与风格卡覆盖手动修改。</p>
          <div className="actions">
            <button
              className="primary"
              onClick={() => {
                change({ edit: undefined })
                setResetOpen(false)
              }}
            >
              覆盖并生成
            </button>
            <button className="quiet" onClick={() => setResetOpen(false)}>
              取消
            </button>
          </div>
        </Modal>
      )}

      {deleteOpen && (
        <Modal title="删除项目" close={() => setDeleteOpen(false)}>
          <h2>删除项目「{project.title || "未命名项目"}」？</h2>
          <p>将移除此创作室项目与裁决草稿，不影响你的收藏作品与已确认偏好。</p>
          <div className="actions">
            <button className="primary" onClick={() => void confirmDeleteProject()}>
              确认删除
            </button>
            <button className="quiet" onClick={() => setDeleteOpen(false)}>
              取消
            </button>
          </div>
        </Modal>
      )}
    </div>
  )
}
