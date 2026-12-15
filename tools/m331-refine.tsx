// 复用正式版候选与交互，加载 M3.3.1 96 张高质量校准库与 DeepSeek v4 实测观察，独立隔离保存。
import { createRoot } from "react-dom/client"
import { Portfolio } from "../src/Profile"
import { buildProfileSnapshot } from "../src/holdout"
import type { Round, StoreRound } from "../src/refine"
import type { Change, Saved, Source } from "../src/taste"
import "../src/style.css"
import "../src/personal.css"

type Item = { id: number; name: string; hash: string; thumb: string; colors: string[] }
type RecordRow = { hash: string; result: null | Pick<Source, "fields" | "model"> }
type Payload = { version: string; storageKey: string; items: Item[]; records: RecordRow[] }

const { storageKey, items, records }: Payload = JSON.parse(document.getElementById("samples")!.textContent!)
const key = storageKey || "tasteos:m331:curated:v1"

const works = items.map(({ id, name, thumb, colors, hash }) => ({
  id,
  name,
  src: thumb,
  colors,
  hash,
}))

const history = records
  .map(({ hash, result }, i) => ({
    id: i + 1,
    workId: i + 1,
    hash,
    model: result?.model ?? "",
    fields: result?.fields ?? null,
    review: null,
    sampler: 1,
    schema: 4,
  }))
  .reverse()

const readRounds = (): Round[] => {
  try {
    return JSON.parse(localStorage.getItem(key + ":rounds") ?? "[]")
  } catch {
    return []
  }
}

const store: StoreRound = async (r) => {
  const previous = readRounds()
  if ((previous.find((v) => v.id === r.id)?.revision ?? 0) + 1 !== r.revision) {
    throw new Error("记录已变化，请刷新页面。")
  }
  try {
    localStorage.setItem(key + ":rounds", JSON.stringify([r, ...previous.filter((v) => v.id !== r.id)]))
  } catch {
    throw new Error("请允许本地存储后再保存。")
  }
}

function read(): Saved[] {
  try {
    return JSON.parse(localStorage.getItem(key) ?? "[]")
  } catch {
    return []
  }
}

function latest(rows: Saved[]) {
  return [...new Map(rows.map((r) => [r.topic, r])).values()].sort((a, b) => b.id - a.id)
}

const save: Change = async (topic, previous, value) => {
  const rows = read()
  if ((latest(rows).find((r) => r.topic === topic)?.id ?? null) !== previous) {
    throw new Error("记录有变动，请刷新页面。")
  }
  if (value) {
    rows.push({ topic, value, id: (rows.at(-1)?.id ?? 0) + 1, saved: Math.floor(Date.now() / 1000) })
  } else {
    rows.splice(
      rows.findIndex((r) => r.id === previous),
      1,
    )
  }
  try {
    localStorage.setItem(key, JSON.stringify(rows))
  } catch {
    throw new Error("请允许本地存储后再保存。")
  }
  return latest(rows)
}

function exportM34Profile() {
  const snapshot = buildProfileSnapshot("curated-browser", works, history, latest(read()), readRounds())
  const blob = new Blob([JSON.stringify(snapshot, null, 2)], { type: "application/json" })
  const url = URL.createObjectURL(blob)
  const link = document.createElement("a")
  link.href = url
  link.download = "m34-profile-curated.json"
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

createRoot(document.getElementById("root")!).render(
  <>
    <header>
      <div className="review-top">
        <strong>TasteOS</strong>
        <small>高质量校准　/　96 张精品对照 · deepseek-flash　/　判断只保存在此浏览器，与工程样本和个人档案隔离</small>
        <button type="button" className="quiet" onClick={exportM34Profile}>
          导出 M3.4 档案
        </button>
      </div>
    </header>
    <main className="personal">
      <Portfolio
        works={works}
        history={history}
        startRefine={true}
        corpus="curated"
        sessions={readRounds()}
        store={store}
        initial={latest(read())}
        save={save}
      />
    </main>
  </>,
)
