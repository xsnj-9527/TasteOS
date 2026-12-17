import { auditBriefPrivacy } from "./studio"
import { useRef, useState } from "react"
import { invoke, isTauri } from "@tauri-apps/api/core"
import { Check, Download, FileUp, Layers, Plus, Trash2 } from "lucide-react"
import { Modal } from "./Modal"
import taxonomy from "./taxonomy.json" with { type: "json" }
import type { Artwork, Saved, Source } from "./taste"
import type { Round } from "./refine"
import {
  buildStyleCardFromTaste,
  diffStyleCard,
  hasOriginalEvidence,
  parseStyleCard,
  sanitizeCardId,
  nextCardId,
  serializeStyleCard,
  STYLE_CARD_CONFIDENCE,
  STYLE_CARD_KINDS,
  STYLE_CARD_STATUS,
  type StyleCardKind,
  type StyleCardRecord,
  type StyleCardStatus,
} from "./styleCard"

type PickedCard = { fileName: string; content: string }

type Props = {
  cards: StyleCardRecord[]
  history: Source[]
  saved: Saved[]
  rounds: Round[]
  works: Artwork[]
  selectedIds: string[]
  busy: boolean
  onToggleCard: (id: string) => void
  onSaveCard: (card: StyleCardRecord) => Promise<void>
  onDeleteCard: (id: string) => Promise<void>
  onOpenStudio: () => void
}

async function exportMarkdownFile(fileName: string, markdown: string) {
  if (isTauri()) {
    return invoke<boolean>("export_style_card", { fileName, markdown })
  }
  const link = document.createElement("a")
  link.href = URL.createObjectURL(new Blob([markdown], { type: "text/markdown;charset=utf-8" }))
  link.download = fileName
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 1000)
  return true
}

function splitList(raw: string): string[] {
  return raw
    .split(/[,，]/)
    .map((s) => s.trim())
    .filter(Boolean)
}

export function StyleCards({
  cards,
  history,
  saved,
  rounds,
  works,
  selectedIds,
  busy,
  onToggleCard,
  onSaveCard,
  onDeleteCard,
  onOpenStudio,
}: Props) {
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [notice, setNotice] = useState("")
  const [error, setError] = useState("")
  const [pendingDiff, setPendingDiff] = useState<{ existing: StyleCardRecord; incoming: StyleCardRecord } | null>(null)
  const [renameId, setRenameId] = useState("")
  const [editing, setEditing] = useState<StyleCardRecord | null>(null)
  const [creating, setCreating] = useState(false)
  const [deleting, setDeleting] = useState<StyleCardRecord | null>(null)

  // 从个人品味新建卡片表单状态
  const [newId, setNewId] = useState("personal-poster-taste")
  const [newTitle, setNewTitle] = useState("我的个人品味风格卡")
  const [newKind, setNewKind] = useState<StyleCardKind>("taste-cluster")
  const [newMedium, setNewMedium] = useState("poster")

  async function processImported(fileName: string, content: string) {
    setError("")
    setNotice("")
    try {
      const incoming = parseStyleCard(content, fileName)
      const existing = cards.find((c) => c.meta.id === incoming.meta.id)
      if (existing) {
        setRenameId(nextCardId(incoming.meta.id, cards))
        setPendingDiff({ existing, incoming })
        return
      }
      await onSaveCard(incoming)
      setNotice(
        `已导入风格卡「${incoming.meta.title}」` +
          (incoming.confidenceAdjusted ? "（单样本自动标记置信度为 low）" : "")
      )
    } catch (e) {
      setError(String(e))
    }
  }

  async function handleImportClick() {
    setError("")
    setNotice("")
    if (isTauri()) {
      try {
        const picked = await invoke<PickedCard | null>("pick_style_card")
        if (!picked) {
          setNotice("已取消导入")
          return
        }
        await processImported(picked.fileName, picked.content)
      } catch (e) {
        setError(String(e))
      }
    } else {
      fileInputRef.current?.click()
    }
  }

  async function resolveDuplicate(mode: "overwrite" | "rename") {
    if (!pendingDiff) return
    const { incoming } = pendingDiff
    const targetId = mode === "overwrite" ? incoming.meta.id : sanitizeCardId(renameId)
    if (!targetId) {
      setError("请填写有效的新卡片 ID")
      return
    }
    if (mode === "rename" && cards.some((c) => c.meta.id === targetId)) {
      setError(`ID「${targetId}」已存在，请更换其他 ID`)
      return
    }
    const nextCard: StyleCardRecord = {
      ...incoming,
      meta: { ...incoming.meta, id: targetId, updated: new Date().toISOString().slice(0, 10) },
    }
    try {
      await onSaveCard(nextCard)
      setPendingDiff(null)
      setNotice(mode === "overwrite" ? `已覆盖更新「${targetId}」` : `已另存为新卡「${targetId}」`)
    } catch (e) {
      setError(String(e))
    }
  }

  async function handleCreateFromTaste() {
    setError("")
    const id = sanitizeCardId(newId)
    if (!id || !newTitle.trim()) {
      setError("请填写有效的风格卡 ID 和名称")
      return
    }
    const card = buildStyleCardFromTaste({
      id,
      title: newTitle.trim(),
      kind: newKind,
      medium: newMedium,
      saved,
      history,
      rounds,
      works,
    })
    const existing = cards.find((c) => c.meta.id === id)
    if (existing) {
      setCreating(false)
      setRenameId(nextCardId(id, cards))
      setPendingDiff({ existing, incoming: card })
      return
    }
    try {
      await onSaveCard(card)
    } catch (e) {
      setError(String(e))
      return
    }
    setCreating(false)
    setNotice(`已从个人品味生成风格卡「${card.meta.title}」`)
  }

  async function handleExport(card: StyleCardRecord) {
    setError("")
    setNotice("")
    try {
      const md = serializeStyleCard(card)
      const issues = auditBriefPrivacy(md, works)
      if (issues.length) throw new Error("已阻止导出，请先清理风格卡内容。" + issues.join("、"))
      const ok = await exportMarkdownFile(`${card.meta.id}.md`, md)
      setNotice(ok ? `已导出 ${card.meta.id}.md（保留未知 YAML 字段，不含个人路径）` : "已取消导出")
    } catch (e) {
      setError(String(e))
    }
  }

  return (
    <section aria-label="风格卡库">
      <div className="m4-cards-head">
        <div>
          <strong>兼容风格卡库</strong>
          <small className="block">
            支持导入、编辑和导出 taste-atlas Markdown + YAML 风格卡。导入时只读解析，绝不改动原文件。
          </small>
        </div>
        <div className="actions">
          <button className="outline-btn" disabled={busy} onClick={() => void handleImportClick()}>
            <FileUp />
            导入旧卡 (.md)
          </button>
          <button className="primary" disabled={busy} onClick={() => setCreating(true)}>
            <Plus />
            从已确认品味新建
          </button>
        </div>
      </div>

      {!isTauri() && (
        <input
          ref={fileInputRef}
          type="file"
          accept=".md,text/markdown"
          hidden
          onChange={(e) => {
            const file = e.target.files?.[0]
            e.target.value = ""
            if (!file) return
            void file.text().then((text) => processImported(file.name, text))
          }}
        />
      )}

      {error && (
        <div role="alert" className="mb-4">
          {error}{" "}
          <button type="button" onClick={() => setError("")}>
            关闭
          </button>
        </div>
      )}
      {notice && (
        <div role="status" className="mb-4 text-left" style={{ color: "var(--accent)" }}>
          {notice}
        </div>
      )}

      {!cards.length ? (
        <div className="empty">
          <h2>还没有导入或保存的风格卡</h2>
          <p>请使用右上方按钮导入现有 taste-atlas Markdown 风格卡，或把当前已确认个人品味导出成可携带风格卡。</p>
        </div>
      ) : (
        <div className="m4-card-grid">
          {cards.map((card) => {
            const active = selectedIds.includes(card.meta.id)
            const unknownCount = Object.keys(card.unknownFields).length
            const originals = hasOriginalEvidence(card)
            return (
              <article key={card.meta.id} className="m4-card" data-card-id={card.meta.id}>
                <div className="m4-card-top">
                  <span className="m4-badge">{STYLE_CARD_KINDS[card.meta.kind]}</span>
                  <small>
                    置信度 {card.meta.confidence} · 分析 {card.meta.evidence.analyzed} / 共 {card.meta.evidence.total}
                  </small>
                </div>
                <div>
                  <h3>{card.meta.title}</h3>
                  <span className="m4-mono">
                    id: {card.meta.id} · {STYLE_CARD_STATUS[card.meta.status]} · {card.meta.updated}
                  </span>
                </div>
                <div className="m4-tags">
                  {!originals && <span style={{ color: "#9b331a", borderColor: "#d7aa98" }}>无本地原图 · 无法回看证据</span>}
                  {card.meta.evidence.analyzed <= 1 && <span>单样本已限 low</span>}
                  {unknownCount > 0 && <span>保留 {unknownCount} 个未知字段</span>}
                  {card.meta.forms.map((f) => (
                    <span key={f}>{f}</span>
                  ))}
                </div>
                {!!card.meta.palette?.length && (
                  <div className="palette" aria-label="风格卡色板">
                    {card.meta.palette.map((c) => (
                      <span key={c} title={c} style={{ background: c }} />
                    ))}
                  </div>
                )}
                <p style={{ fontSize: 13 }}>
                  {card.body.split("\n").find((l) => l.trim() && !l.trim().startsWith("#")) ?? "（无正文摘要）"}
                </p>
                <div className="m4-card-foot">
                  <button
                    className={active ? "primary" : "outline-btn"}
                    style={{ minHeight: 34, padding: "0 12px" }}
                    onClick={() => {
                      onToggleCard(card.meta.id)
                    }}
                  >
                    {active && <Check />}
                    {active ? "已用于简报" : "加入简报"}
                  </button>
                  <button
                    className="outline-btn"
                    style={{ minHeight: 34, padding: "0 12px" }}
                    onClick={() => setEditing(structuredClone(card))}
                  >
                    查看 / 编辑
                  </button>
                  <button className="quiet" onClick={() => void handleExport(card)}>
                    <Download />
                    导出 .md
                  </button>
                  <button
                    className="quiet ml-auto"
                    aria-label={`删除风格卡 ${card.meta.title}`}
                    onClick={() => setDeleting(card)}
                  >
                    <Trash2 />
                  </button>
                </div>
              </article>
            )
          })}
        </div>
      )}

      {cards.length > 0 && (
        <div className="actions mt-6 justify-end">
          <button className="primary" onClick={onOpenStudio}>
            <Layers />
            回到设计简报（已选 {selectedIds.length} 张）
          </button>
        </div>
      )}

      {pendingDiff && (
        <Modal title="重名风格卡差异预览" large close={() => setPendingDiff(null)}>
          <div className="m4-modal stack">
            <h2>发现同 ID 风格卡「{pendingDiff.existing.meta.id}」</h2>
            <p>已有同名风格卡在库中，已拦截静默覆盖。请核对以下差异后决定操作。</p>
            {(() => {
              const diff = diffStyleCard(pendingDiff.existing, pendingDiff.incoming)
              if (diff.same) {
                return <p>新导入卡片与当前记录内容完全一致。</p>
              }
              return (
                <>
                  {!!diff.fields.length && (
                    <table className="m4-diff-table">
                      <thead>
                        <tr>
                          <th>字段</th>
                          <th>现有记录</th>
                          <th>待导入版本</th>
                        </tr>
                      </thead>
                      <tbody>
                        {diff.fields.map((row) => (
                          <tr key={row.field}>
                            <td>{row.label}</td>
                            <td>{row.before}</td>
                            <td>{row.after}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                  {!!diff.unknownChanged.length && (
                    <div>
                      <strong>未知 YAML 字段差异（共 {diff.unknownChanged.length} 项）</strong>
                      <div className="m4-diff-lines mt-2">
                        {diff.unknownChanged.map((u) => (
                          <div key={u.key}>
                            {u.kind}: {u.key}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                  {!diff.sameBody && (
                    <div>
                      <strong>Markdown 正文变动</strong>
                      <div className="m4-diff-lines mt-2">
                        {diff.removedLines.map((l, i) => (
                          <div key={"d" + i} className="m4-diff-del">
                            - {l}
                          </div>
                        ))}
                        {diff.addedLines.map((l, i) => (
                          <div key={"a" + i} className="m4-diff-add">
                            + {l}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </>
              )
            })()}
            <label className="field">
              若以新 ID 导入，填写新标识
              <input value={renameId} maxLength={80} onChange={(e) => setRenameId(e.target.value)} />
            </label>
            <div className="actions">
              <button className="primary" onClick={() => void resolveDuplicate("overwrite")}>
                确认覆盖原卡
              </button>
              <button className="outline-btn" onClick={() => void resolveDuplicate("rename")}>
                以新 ID 导入
              </button>
              <button className="quiet" onClick={() => setPendingDiff(null)}>
                取消
              </button>
            </div>
          </div>
        </Modal>
      )}

      {creating && (
        <Modal title="从已确认品味新建风格卡" close={() => setCreating(false)}>
          <h2>新建兼容风格卡</h2>
          <small>仅采集已确认个人品味、非工程校准取舍与脱敏色板，不含本地原图路径。</small>
          <label className="field">
            卡片 ID（字母 / 数字 / 连字符）
            <input value={newId} maxLength={80} onChange={(e) => setNewId(e.target.value)} />
          </label>
          <label className="field">
            卡片标题
            <input value={newTitle} maxLength={80} onChange={(e) => setNewTitle(e.target.value)} />
          </label>
          <label className="field">
            卡片类型（kind）
            <select value={newKind} onChange={(e) => setNewKind(e.target.value as StyleCardKind)}>
              {(Object.entries(STYLE_CARD_KINDS) as [StyleCardKind, string][]).map(([k, v]) => (
                <option key={k} value={k}>
                  {k} · {v}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            适用载体
            <select value={newMedium} onChange={(e) => setNewMedium(e.target.value)}>
              {Object.entries(taxonomy.medium.tags)
                .filter(([k]) => k !== "other")
                .map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}（{k}）
                  </option>
                ))}
            </select>
          </label>
          <div className="actions">
            <button className="primary" onClick={() => void handleCreateFromTaste()}>
              <Check />
              生成并保存
            </button>
            <button className="quiet" onClick={() => setCreating(false)}>
              取消
            </button>
          </div>
        </Modal>
      )}

      {editing && (
        <Modal title="编辑风格卡" large close={() => setEditing(null)}>
          <div className="m4-modal stack">
            <h2>编辑风格卡 · {editing.meta.id}</h2>
            <small>
              证据统计：已分析 {editing.meta.evidence.analyzed} / 作品总数 {editing.meta.evidence.total} ·{" "}
              {hasOriginalEvidence(editing) ? "含原图关联" : "无本地原图关联，无法回看画面证据"}
              {editing.meta.evidence.analyzed <= 1 && " · 单样本置信度锁定为 low"}
            </small>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <label className="field">
                卡片标题
                <input
                  value={editing.meta.title}
                  onChange={(e) => setEditing({ ...editing, meta: { ...editing.meta, title: e.target.value } })}
                />
              </label>
              <label className="field">
                类型（kind）
                <select
                  value={editing.meta.kind}
                  onChange={(e) =>
                    setEditing({ ...editing, meta: { ...editing.meta, kind: e.target.value as StyleCardKind } })
                  }
                >
                  {(Object.entries(STYLE_CARD_KINDS) as [StyleCardKind, string][]).map(([k, v]) => (
                    <option key={k} value={k}>
                      {k} · {v}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                状态（status）
                <select
                  value={editing.meta.status}
                  onChange={(e) =>
                    setEditing({ ...editing, meta: { ...editing.meta, status: e.target.value as StyleCardStatus } })
                  }
                >
                  {(Object.entries(STYLE_CARD_STATUS) as [StyleCardStatus, string][]).map(([k, v]) => (
                    <option key={k} value={k}>
                      {k} · {v}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                置信度（confidence）
                <select
                  value={editing.meta.evidence.analyzed <= 1 ? "low" : editing.meta.confidence}
                  disabled={editing.meta.evidence.analyzed <= 1}
                  onChange={(e) =>
                    setEditing({
                      ...editing,
                      meta: { ...editing.meta, confidence: e.target.value as keyof typeof STYLE_CARD_CONFIDENCE },
                    })
                  }
                >
                  {Object.entries(STYLE_CARD_CONFIDENCE).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                创作者（creators，英文逗号分隔）
                <input
                  value={editing.meta.creators.join(", ")}
                  onChange={(e) =>
                    setEditing({ ...editing, meta: { ...editing.meta, creators: splitList(e.target.value) } })
                  }
                />
              </label>
              <label className="field">
                形式（forms，英文逗号分隔）
                <input
                  value={editing.meta.forms.join(", ")}
                  onChange={(e) =>
                    setEditing({ ...editing, meta: { ...editing.meta, forms: splitList(e.target.value) } })
                  }
                />
              </label>
              <label className="field">
                偏好特征（prefer_tags，如 shape/organic, texture/paper）
                <input
                  value={(editing.meta.preferTags ?? []).join(", ")}
                  onChange={(e) =>
                    setEditing({ ...editing, meta: { ...editing.meta, preferTags: splitList(e.target.value) } })
                  }
                />
              </label>
              <label className="field">
                回避特征（avoid_tags，如 shape/angular）
                <input
                  value={(editing.meta.avoidTags ?? []).join(", ")}
                  onChange={(e) =>
                    setEditing({ ...editing, meta: { ...editing.meta, avoidTags: splitList(e.target.value) } })
                  }
                />
              </label>
            </div>
            <label className="field">
              Markdown 正文
              <textarea
                rows={8}
                style={{ minHeight: 190, fontFamily: "Consolas, monospace" }}
                value={editing.body}
                onChange={(e) => setEditing({ ...editing, body: e.target.value })}
              />
            </label>
            {Object.keys(editing.unknownFields).length > 0 && (
              <details className="m4-unknown">
                <summary>
                  保留的未知 YAML 字段 · {Object.keys(editing.unknownFields).length} 项（导出时原样写回，绝不丢失）
                </summary>
                <pre>{Object.values(editing.unknownFields).join("\n")}</pre>
              </details>
            )}
            <div className="actions">
              <button
                className="primary"
                onClick={() => {
                  const updated: StyleCardRecord = {
                    ...editing,
                    meta: {
                      ...editing.meta,
                      updated: new Date().toISOString().slice(0, 10),
                      confidence: editing.meta.evidence.analyzed <= 1 ? "low" : editing.meta.confidence,
                    },
                  }
                  void onSaveCard(updated).then(() => {
                    setEditing(null)
                    setNotice(`已保存风格卡「${updated.meta.title}」`)
                  }).catch(e => setError(String(e)))
                }}
              >
                <Check />
                保存修改
              </button>
              <button className="outline-btn" onClick={() => void handleExport(editing)}>
                <Download />
                导出兼容 .md
              </button>
              <button className="quiet" onClick={() => setEditing(null)}>
                取消
              </button>
            </div>
          </div>
        </Modal>
      )}

      {deleting && (
        <Modal title="删除风格卡" close={() => setDeleting(null)}>
          <h2>从风格卡库移除「{deleting.meta.title}」？</h2>
          <p>这只会删除应用内保存的卡片副本，不会修改你磁盘上的原始 .md 文件。</p>
          <div className="actions">
            <button
              className="primary"
              onClick={() => {
                const target = deleting
                setDeleting(null)
                void onDeleteCard(target.meta.id).then(() => setNotice(`已移除风格卡「${target.meta.id}」`)).catch(e => setError(String(e)))
              }}
            >
              确认删除
            </button>
            <button className="quiet" onClick={() => setDeleting(null)}>
              取消
            </button>
          </div>
        </Modal>
      )}
    </section>
  )
}
