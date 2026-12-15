import { useEffect, useMemo, useState } from "react"
import { createRoot } from "react-dom/client"
import { ArrowRight, Check, Download, Lock, Undo2 } from "lucide-react"
import {
  sealAnswers,
  seededShufflePairs,
  toCanonicalHumanChoice,
  type HoldoutManifest,
  type HumanAnswer,
  type HumanPresentedChoice,
  type SealedAnswers,
} from "../src/holdout"
import "./m34-answer.css"

type AnswerPayload = {
  holdoutDigest: string
  seed: number
  storageKey: string
  manifest: HoldoutManifest
  images: Record<string, string>
}

type StoredState = {
  started: boolean
  answers: HumanAnswer[]
  sealed: SealedAnswers | null
}

const payload: AnswerPayload = JSON.parse(document.getElementById("holdout-data")!.textContent!)
const { holdoutDigest, seed, storageKey, manifest, images } = payload

const choiceLabels: Record<HumanPresentedChoice, string> = {
  left: "更喜欢左图",
  right: "更喜欢右图",
  left_only: "左图相对更好（不收藏）",
  right_only: "右图相对更好（不收藏）",
  both: "都喜欢",
  neither: "都不喜欢",
  skip: "跳过",
}

const keys: Record<string, HumanPresentedChoice> = {
  ArrowLeft: "left",
  ArrowRight: "right",
  "1": "left_only",
  "2": "right_only",
  b: "both",
  n: "neither",
  s: "skip",
}

function readState(): StoredState {
  try {
    const raw = localStorage.getItem(storageKey)
    if (!raw) return { started: false, answers: [], sealed: null }
    const parsed = JSON.parse(raw) as StoredState
    const sealed = parsed.sealed ?? null
    return {
      started: Boolean(sealed),
      answers: Array.isArray(parsed.answers) ? parsed.answers : [],
      sealed,
    }
  } catch {
    return { started: false, answers: [], sealed: null }
  }
}

function downloadJson(filename: string, obj: unknown) {
  const blob = new Blob([JSON.stringify(obj, null, 2)], { type: "application/json" })
  const url = URL.createObjectURL(blob)
  const a = document.createElement("a")
  a.href = url
  a.download = filename
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function AnswerApp() {
  const [state, setState] = useState<StoredState>(() => readState())
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")

  const pairs = useMemo(() => seededShufflePairs(manifest, seed), [])
  const currentIdx = state.answers.length
  const current = !state.sealed && state.started && currentIdx < pairs.length ? pairs[currentIdx] : null
  const completed = state.answers.length >= pairs.length

  function updateState(next: StoredState) {
    setError("")
    try {
      localStorage.setItem(
        storageKey,
        JSON.stringify({ answers: next.answers, sealed: next.sealed }),
      )
      setState(next)
    } catch {
      setError("无法写入浏览器本地存储，请允许本地存储后重试。")
    }
  }

  function startOrResume() {
    updateState({ ...state, started: true })
  }

  function recordChoice(choice: HumanPresentedChoice) {
    if (!current || state.sealed || busy) return
    const nextAnswer: HumanAnswer = {
      pairId: current.pair.id,
      order: current.order,
      swapped: current.swapped,
      presentedChoice: choice,
      canonicalChoice: toCanonicalHumanChoice(choice, current.swapped),
      at: Date.now(),
    }
    updateState({
      ...state,
      started: true,
      answers: [...state.answers, nextAnswer],
    })
    window.scrollTo(0, 0)
  }

  function undoLast() {
    if (state.sealed || !state.answers.length || busy) return
    updateState({
      ...state,
      started: true,
      answers: state.answers.slice(0, -1),
    })
    window.scrollTo(0, 0)
  }

  async function finalizeSeal() {
    if (state.sealed || !completed || busy) return
    setBusy(true)
    setError("")
    try {
      const sealed = await sealAnswers(holdoutDigest, seed, state.answers)
      const next: StoredState = { ...state, started: true, sealed }
      localStorage.setItem(storageKey, JSON.stringify({ answers: next.answers, sealed }))
      setState(next)
      downloadJson("m34-answers-sealed.json", sealed)
    } catch (e) {
      setError("封存答案失败：" + String(e))
    } finally {
      setBusy(false)
    }
  }

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (state.sealed || !state.started || e.repeat || e.altKey || e.metaKey || e.ctrlKey) return
      const k = e.key.length === 1 ? e.key.toLowerCase() : e.key
      if (k === "z" && state.answers.length > 0) {
        e.preventDefault()
        undoLast()
      } else if (current && Object.hasOwn(keys, k)) {
        e.preventDefault()
        recordChoice(keys[k])
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  })

  const breakdown = useMemo(() => {
    const a = state.answers
    return {
      explicit: a.filter((x) => x.presentedChoice === "left" || x.presentedChoice === "right").length,
      relativeOnly: a.filter((x) => x.presentedChoice === "left_only" || x.presentedChoice === "right_only").length,
      both: a.filter((x) => x.presentedChoice === "both").length,
      neither: a.filter((x) => x.presentedChoice === "neither").length,
      skip: a.filter((x) => x.presentedChoice === "skip").length,
    }
  }, [state.answers])

  return (
    <>
      <header>
        <div className="review-top">
          <strong>TasteOS</strong>
          <small>M3.4 留出盲测　/　{manifest.version} · 共 {pairs.length} 组 · 答案封存前绝不揭示模型预测</small>
        </div>
      </header>
      <main className="m34-main">
        <div className="refine">
          <div className="ref-head">
            <span className="m34-badge">
              <Lock />
              留出集摘要 {holdoutDigest.slice(0, 12)} · 种子 {seed}
            </span>
            {state.started && (
              <small>
                已完成 {state.answers.length} / {pairs.length} 组{state.sealed ? " · 已封存锁定" : ""}
              </small>
            )}
          </div>

          {error && <p role="alert">{error}</p>}

          {!state.started && !state.sealed ? (
            <section className="ref-intro">
              <div>
                <h1>
                  留出偏好盲测<em>Holdout</em>
                </h1>
                <p>
                  这批作品属于 M3.4 独立留出集，与工程样本及校准题库严格隔离。回答期间页面不展示、也不接触任何模型预测。
                </p>
                <p>
                  主选「更喜欢」（← / →）；若两张都不太想收藏，可选择「只是相对更好（不收藏）」（1 / 2）；也可随时使用都喜欢（B）、都不喜欢（N）、跳过（S）或撤销上一题（Z）。
                </p>
                <button className="primary" onClick={startOrResume}>
                  {state.answers.length > 0 ? "继续盲答" : "开始盲答"}
                  <ArrowRight />
                </button>
              </div>
              {pairs[0] && (
                <div className="ref-sample">
                  <img src={images[pairs[0].left.sha256]} alt="" />
                  <img src={images[pairs[0].right.sha256]} alt="" />
                </div>
              )}
            </section>
          ) : current ? (
            <div className="ref-question">
              <progress value={state.answers.length} max={pairs.length} />
              <h2>你更喜欢哪一张？</h2>
              <small>
                第 {currentIdx + 1} / {pairs.length} 组 · 方向：{current.pair.medium}
              </small>
              <div className="ref-pair" style={{ marginTop: 18 }}>
                {(["left", "right"] as const).map((side) => {
                  const item = current[side]
                  const onlyChoice: HumanPresentedChoice = side === "left" ? "left_only" : "right_only"
                  const sideTitle = side === "left" ? "左图" : "右图"
                  return (
                    <div key={side} className="ref-option">
                      <button
                        className="ref-card"
                        aria-label={sideTitle}
                        disabled={busy}
                        onClick={() => recordChoice(side)}
                      >
                        <img src={images[item.sha256]} alt="" />
                        <span>
                          <kbd>{side === "left" ? "←" : "→"}</kbd> 更喜欢（{sideTitle}）
                        </span>
                      </button>
                      <button
                        className="quiet ref-only"
                        aria-label={choiceLabels[onlyChoice]}
                        disabled={busy}
                        onClick={() => recordChoice(onlyChoice)}
                      >
                        只是相对更好（不收藏） <kbd>{side === "left" ? "1" : "2"}</kbd>
                      </button>
                    </div>
                  )
                })}
              </div>
              <div className="ref-controls">
                {(
                  [
                    ["both", "B"],
                    ["neither", "N"],
                    ["skip", "S"],
                  ] as const
                ).map(([c, k]) => (
                  <button
                    key={c}
                    className="outline-btn"
                    aria-label={choiceLabels[c]}
                    disabled={busy}
                    onClick={() => recordChoice(c)}
                  >
                    {choiceLabels[c]} <kbd>{k}</kbd>
                  </button>
                ))}
                <button className="quiet" disabled={!state.answers.length || busy} onClick={undoLast}>
                  <Undo2 />
                  撤销选择 <kbd>Z</kbd>
                </button>
              </div>
              <small>仅在「明确二选一（← / →）」时计入预测主准确率，其余回答会在报告中单列统计。</small>
            </div>
          ) : (
            <section className="ref-results">
              <div className="title-row">
                <h1>{state.sealed ? "答案已封存锁定" : "盲答完成，准备封存"}</h1>
                {!state.sealed && (
                  <button className="quiet" disabled={!state.answers.length || busy} onClick={undoLast}>
                    <Undo2 />
                    撤销上一题 <kbd>Z</kbd>
                  </button>
                )}
              </div>

              <div className="m34-stats">
                <span>明确二选一：{breakdown.explicit} 组</span>
                <span>仅相对更好：{breakdown.relativeOnly} 组</span>
                <span>都喜欢：{breakdown.both} 组</span>
                <span>都不喜欢：{breakdown.neither} 组</span>
                <span>跳过：{breakdown.skip} 组</span>
              </div>

              {state.sealed ? (
                <div className="m34-seal-box">
                  <small className="accent">SHA-256 双向盲测封存已生效 · 只读锁定</small>
                  <p>当前人类答案集已计算完整性封存摘要并锁定，不可再作修改或撤销。请将导出的答案文件与模型封存预测一起交给报告生成器进行揭示。</p>
                  <div className="m34-seal-hash" data-testid="answer-seal">
                    {state.sealed.answerSeal}
                  </div>
                  <div className="actions">
                    <button
                      className="primary"
                      onClick={() => downloadJson("m34-answers-sealed.json", state.sealed)}
                    >
                      <Download />
                      再次下载已封存答案
                    </button>
                  </div>
                </div>
              ) : (
                <div className="m34-seal-box">
                  <small className="accent">封存前最后核对</small>
                  <p>点击下方按钮将立即按规范化 JSON 计算 SHA-256 封存摘要并锁定页面，同时自动下载 <code>m34-answers-sealed.json</code>。</p>
                  <div className="actions">
                    <button className="primary" disabled={busy} onClick={() => void finalizeSeal()}>
                      <Check />
                      封存并导出答案
                    </button>
                  </div>
                </div>
              )}
            </section>
          )}
        </div>
      </main>
    </>
  )
}

createRoot(document.getElementById("root")!).render(<AnswerApp />)
