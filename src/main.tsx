import { useEffect, useRef, useState } from "react"
import { createRoot } from "react-dom/client"
import { isTauri } from "@tauri-apps/api/core"
import { getCurrentWindow } from "@tauri-apps/api/window"
import { ArrowRight, ArrowUpRight, Check, ChevronDown, ChevronLeft, ChevronRight, Copy, Download,
  FolderOpen, GalleryHorizontalEnd, Grid2X2, Heart, List, Maximize2, PenLine, Plus, RotateCcw,
  ScanEye, SlidersHorizontal, Trash2, Undo2 } from "lucide-react"
import { answers, confirmTaste, feedback, initialDemo, preview, works,
  type Answer, type Demo, type Preference, type Project, type Work } from "./model"
import { exportBrief, loadDemo, saveDemo } from "./storage"
import { Modal } from "./Modal"
import { Personal } from "./Personal"
import "./style.css"
import "./personal.css"

const pages = [
  { name: "收藏", en: "Collection", icon: GalleryHorizontalEnd },
  { name: "我的品味", en: "Taste", icon: Heart },
  { name: "创作室", en: "Studio", icon: PenLine },
]
const observation = "你可能喜欢纸张质感和规则造型。"

function Palette({ work }: { work: Work }) {
  return <span className="palette" aria-label="示例色板">{work.colors.map(color =>
    <span key={color} title={color} style={{ background: color }} />)}</span>
}

function Viewer({ work, choose, close }: { work: Work, choose: (w: Work) => void, close: () => void }) {
  const index = works.indexOf(work)
  const advance = (n: number) => choose(works[(index + n + works.length) % works.length])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "ArrowRight") advance(1)
      if (e.key === "ArrowLeft") advance(-1)
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  })
  return <Modal title="查看作品" large close={close}>
    <div className="viewer">
      <img src={art(work)} alt={work.title} />
      <section className="stack">
        <small>示例收藏　/　0{index+1}</small>
        <h2>{work.title}</h2>
        <Palette work={work} />
        <div className="rule" />
        <strong>示例观察</strong>
        <p>{work.observation}</p>
        <div className="flex gap-3">
          <button className="outline-btn" onClick={() => advance(-1)} aria-label="上一件"><ChevronLeft /></button>
          <button className="outline-btn" onClick={() => advance(1)} aria-label="下一件"><ChevronRight /></button>
        </div>
      </section>
    </div>
  </Modal>
}

const art = (work: Work) => "/art/" + work.id + ".jpg"

type Evidence = { current?: Preference, open: (work: Work) => void }
function Collection({ current, open, next }: Evidence & { next: () => void }) {
  const [list, setList] = useState(false)
  return <>
    <div className="title-row">
      <h1>示例收藏<em>Collection</em></h1>
      <div className="flex items-center gap-2">
        <small className="mr-3">3 件作品</small>
        <button className="icon" title="网格视图" aria-pressed={!list} onClick={() => setList(false)}><Grid2X2 /></button>
        <button className="icon" title="列表视图" aria-pressed={list} onClick={() => setList(true)}><List /></button>
      </div>
    </div>
    <section aria-label="作品" className={list ? "list" : "gallery"}>
      {works.map((work,i) => <button className="print" key={work.id} onClick={() => open(work)}>
        <div className="art"><img src={art(work)} alt="" /><span><Maximize2 /></span></div>
        <div className="caption"><span className="num">0{i+1}</span><strong>{work.title}</strong>
          {list && <p>{work.observation}</p>}<Palette work={work} /></div>
      </button>)}
    </section>
    <section className="insight">
      <div className="flex items-center gap-2 accent"><ScanEye />{current ? "已确认反馈" : "品味观察"}</div>
      <p>{current ? feedback(current).join("，") || "这条观察与你的偏好不符。" : observation}</p>
      <button className="primary" onClick={next}>{current ? "查看我的品味" : "确认偏好"}<ArrowRight /></button>
    </section>
  </>
}

function Taste({ current, open, save, undo, next }: Evidence & {
  save: (p: Preference) => void, undo: () => void, next: () => void
}) {
  const [editing, setEditing] = useState(!current)
  const [answer, setAnswer] = useState<Answer | undefined>(current?.answer)
  const [paper, setPaper] = useState(current?.paper ?? true)
  const [geometry, setGeometry] = useState(current?.geometry ?? true)
  const [note, setNote] = useState(current?.note ?? "")
  const partial = answer === answers[1]
  const invalid = partial && (paper === geometry)
  return <>
    <div className="title-row"><h1>我的品味<em>Taste</em></h1></div>
    <div className="taste">
      <section>
        <div className="collage">{works.map(w =>
          <button key={w.id} onClick={() => open(w)}><img src={art(w)} alt={w.title} /></button>)}</div>
        <div className="flex justify-between items-baseline mt-5"><strong>示例收藏 · 印刷海报</strong><small>3 件作品</small></div>
        <p className="mt-3">三张作品都保留着纸面颗粒。拱门和落日的轮廓规整，花茎则沿着自然的曲线生长。</p>
        <small className="block mt-3">固定示例观察 · 点击作品可查看依据</small>
      </section>
      <section className="stack">
        {editing ? <>
          <span className="accent flex items-center gap-2"><ScanEye />品味观察</span>
          <h2>{observation}</h2>
          <p>这符合你挑选海报时的偏好吗？</p>
          <div className="flex flex-wrap gap-2">{answers.map(a =>
            <button key={a} className="outline-btn" aria-pressed={a === answer} onClick={() => setAnswer(a)}>{a}</button>)}</div>
          {partial && <fieldset>
            <legend>只勾选你喜欢的部分</legend>
            <div className="flex flex-wrap gap-6 mt-3">
              <label><input type="checkbox" checked={paper} onChange={e => setPaper(e.target.checked)} />纸张质感</label>
              <label><input type="checkbox" checked={geometry} onChange={e => setGeometry(e.target.checked)} />规则造型</label>
            </div>
            {invalid && <small className="block mt-2">请保留一项，或更改上面的判断。</small>}
          </fieldset>}
          {answer && <label className="field">补充偏好（仅限海报，可选）
            <input value={note} maxLength={180} placeholder="例如，海报更喜欢有机曲线" onChange={e => setNote(e.target.value)} />
          </label>}
          {answer === answers[2] && <p>两项都不会作为喜好写入简报。</p>}
          <div className="actions"><button className="primary" disabled={!answer || invalid}
            onClick={() => { if (answer) { save(confirmTaste(answer, paper, geometry, note)); setEditing(false) } }}>
            保存偏好<Check /></button>
            {current && <button onClick={() => { setEditing(false); setAnswer(current.answer); setPaper(current.paper)
              setGeometry(current.geometry); setNote(current.note) }}>取消</button>}
          </div>
        </> : current && <>
          <span className="accent flex items-center gap-2"><Check />已确认 · 仅限海报</span>
          <h2>{feedback(current).join("，") || "这条观察与你的偏好不符。"}</h2>
          <p>原观察　{observation}</p>
          <p>你的判断　{current.answer}</p>
          <small>{new Date(current.time).toLocaleString("zh-CN")} · 示例档案</small>
          <div className="actions">
            <button className="outline-btn" onClick={() => setEditing(true)}><SlidersHorizontal />修改偏好</button>
            <button className="quiet" onClick={undo}><Undo2 />撤销上次确认</button>
          </div>
          <div className="rule" />
          <div><button className="primary" onClick={next}>进入创作室<ArrowRight /></button></div>
        </>}
      </section>
    </div>
  </>
}

function Studio({ data, update, taste }: { data: Demo, update: (d: Demo) => void, taste: () => void }) {
  const [message, setMessage] = useState("")
  const [busy, setBusy] = useState(false)
  const [reset, setReset] = useState(false)
  const current = data.history.at(-1)
  const project = data.projects[data.active]
  const rules = feedback(current)
  const { source, stale, text } = preview(project, current)
  const disabled = busy || stale || !project.title.trim() || !text.trim()
  function change(patch: Partial<Project>) {
    setMessage("")
    update({ ...data, projects: data.projects.map((p,i) => i === data.active ? {...p, ...patch} : p) })
  }
  async function output(copy: boolean) {
    setBusy(true)
    setMessage("")
    try {
      if (copy) {
        await navigator.clipboard.writeText(text)
        setMessage("已复制 Markdown")
      } else if (await exportBrief(text)) {
        change({ exported: new Date().toISOString() })
        setMessage("已导出简报")
      } else setMessage("已取消保存，草稿已保留")
    } catch (e) {
      setMessage((copy ? "复制失败" : "保存失败") + "，草稿已保留。 " + String(e))
    } finally { setBusy(false) }
  }
  return <>
    <div className="title-row"><h1>创作室<em>Studio</em></h1>
      <button className="outline-btn" disabled={busy} onClick={() => update({...data, active: data.projects.length,
        projects: [...data.projects, { title: "", medium: "网页", include: true }]})}><Plus />新建项目</button></div>
    <div className="studio">
      <fieldset className="stack" disabled={busy}>
        <label className="field">当前项目
          <select value={data.active} onChange={e => update({...data, active: Number(e.target.value)})}>
            {data.projects.map((p,i) => <option key={i} value={i}>{i+1}　{p.title || "未命名项目"}</option>)}
          </select>
        </label>
        <label className="field">项目目标<input placeholder="个人电影观后感网站" maxLength={160}
          value={project.title} onChange={e => change({title: e.target.value})} /></label>
        <div className="flex gap-2">{(["网页","海报"] as const).map(m =>
          <button key={m} className="outline-btn flex-1" aria-pressed={project.medium === m} onClick={() => change({medium:m})}>{m}</button>)}</div>
        <div className="rule" />
        <strong>示例收藏 · 印刷海报</strong>
        {rules.length > 0 ? <>
          <label><input type="checkbox" checked={project.include} onChange={e => change({include:e.target.checked})} />引用已确认偏好</label>
          <p>{rules.join("，")}</p>
        </> : <p>当前没有可引用的已确认偏好。</p>}
        <button className="quiet self-start" onClick={taste}>查看我的品味<ArrowUpRight /></button>
      </fieldset>
      <section className="editor">
        <div className="flex flex-wrap items-center gap-3">
          <strong>DESIGN.md</strong><small>本地固定模板 · 可编辑</small>
          {project.edit && <button className="quiet ml-auto" disabled={busy} onClick={() => setReset(true)}><RotateCcw />重新生成</button>}
        </div>
        {stale && <div role="alert">项目或偏好已更改。下方保留旧稿，请重新生成后再导出。</div>}
        <textarea aria-label="Markdown 简报" spellCheck={false} value={text} readOnly={busy || stale}
          onChange={e => change({ edit: e.target.value === source ? undefined : {source, text:e.target.value} })} />
        <div className="actions justify-end">
          <button className="outline-btn" disabled={disabled} onClick={() => output(true)}><Copy />复制 Markdown</button>
          <button className="primary" disabled={disabled} onClick={() => output(false)}><Download />保存 DESIGN.md</button>
        </div>
        <p role="status">{!project.title.trim() ? "请填写项目目标" : message}</p>
      </section>
    </div>
    {reset && <Modal title="重新生成" close={() => setReset(false)}>
      <h2>重新生成简报？</h2><p>将按当前项目和偏好更新简报，覆盖本项目的手动编辑。</p>
      <div className="actions"><button className="primary" onClick={() => { change({edit:undefined}); setReset(false) }}>覆盖并生成</button>
        <button onClick={() => setReset(false)}>取消</button></div>
    </Modal>}
  </>
}

function Logo() {
  return <div className="logo"><svg viewBox="0 0 40 40" width="35" height="35" aria-hidden="true">
    {Array.from({length:12},(_,i) => <path key={i} transform={"rotate("+i*30+" 20 20)"} d="M20 1V16.8" stroke="currentColor" strokeWidth="5.3" />)}
  </svg>TasteOS</div>
}

function App() {
  const [personal, setPersonal] = useState(() => isTauri() && localStorage.getItem("tasteos:view") !== "demo")
  const [demo, setDemo] = useState<Demo | null>()
  const [page, setPage] = useState(0)
  const [work, setWork] = useState<Work>()
  const [menu, setMenu] = useState(false)
  const [clear, setClear] = useState(false)
  const [error, setError] = useState("")
  const [pending, setPending] = useState(false)
  const [exitWarning, setExitWarning] = useState(false)
  const failed = useRef(false)
  const queue = useRef(Promise.resolve())
  const latest = useRef(0)
  useEffect(() => { loadDemo().then(setDemo).catch(e => setError(String(e))) }, [])
  useEffect(() => {
    if (!isTauri()) return
    const listener = getCurrentWindow().onCloseRequested(async event => {
      // 等待最后一次输入写入 SQLite。若写入失败，让用户决定是否放弃。
      let saving
      do {
        saving = queue.current
        await saving
      } while (saving !== queue.current)
      if (failed.current) {
        event.preventDefault()
        setExitWarning(true)
      }
    })
    return () => { void listener.then(unlisten => unlisten()) }
  }, [])
  function update(data: Demo | null) {
    setDemo(data)
    setPending(true)
    const revision = ++latest.current
    queue.current = queue.current.then(() => saveDemo(data))
      .then(() => {
        if (revision === latest.current) {
          failed.current = false
          setError("")
        }
      })
      .catch(e => {
        if (revision === latest.current) {
          failed.current = true
          setError(String(e))
        }
      })
      .finally(() => { if (revision === latest.current) setPending(false) })
  }
  const go = (n: number) => { setPage(n); window.scrollTo(0,0) }
  const current = demo?.history.at(-1)
  function switchView(personal: boolean) {
    setPersonal(personal)
    localStorage.setItem("tasteos:view",personal ? "personal" : "demo")
    go(0)
  }
  if (personal) return <Personal logo={<Logo />} showDemo={() => switchView(false)} />
  return <>
    <header><div className="bar">
      <Logo />
      {demo && <nav>{pages.map(({name, icon: Icon},i) =>
        <button key={name} aria-current={i === page ? "page" : undefined} onClick={() => go(i)}><Icon />{name}</button>)}</nav>}
      <div className="demo-tools flex items-center gap-4 justify-self-end">
      {isTauri() && <button disabled={pending || !!(error && demo!==undefined)} className="quiet" onClick={() => switchView(true)}>我的收藏</button>}
      {demo && <div className="relative justify-self-end">
        <button className="profile" aria-expanded={menu} onClick={() => setMenu(!menu)}><FolderOpen />示例档案<ChevronDown size={15} /></button>
        {menu && <Modal title="示例档案" close={() => setMenu(false)}>
          <h2>示例档案</h2><p>作品、观察和项目均为本地示例，与个人档案隔离。清空后可以重新体验。</p>
          <button className="quiet accent" onClick={() => { setMenu(false); setClear(true) }}><Trash2 />清空示例</button>
        </Modal>}
      </div>}
      </div>
    </div></header>
    <main>
      {error && <div role="alert">{demo === undefined ? "无法读取档案" : "本地保存失败，请先不要关闭应用"}　{error}　
        <button onClick={() => demo === undefined ? location.reload() : update(demo)}>重试</button></div>}
      {demo === null && <div className="empty"><h1>收藏</h1><p>示例已清空。重新体验将载入三件原创海报。</p>
        <button className="primary" onClick={() => update(initialDemo())}>体验示例收藏<ArrowRight /></button></div>}
      {demo && page === 0 && <Collection current={current} open={setWork} next={() => go(1)} />}
      {demo && page === 1 && <Taste key={demo.history.length} current={current} open={setWork}
        save={p => update({...demo, history:[...demo.history,p]})}
        undo={() => update({...demo, history:demo.history.slice(0,-1)})} next={() => go(2)} />}
      {demo && page === 2 && <Studio key={demo.active} data={demo} update={update} taste={() => go(1)} />}
      {work && <Viewer work={work} choose={setWork} close={() => setWork(undefined)} />}
      {clear && <Modal title="清空示例" close={() => setClear(false)}>
        <h2>清空示例收藏？</h2><p>这会移除所有示例偏好和项目草稿，无法撤销。已导出的文件会保留。</p>
        <div className="actions"><button className="primary" onClick={() => { update(null); go(0); setClear(false) }}>确认清空</button>
          <button onClick={() => setClear(false)}>取消</button></div>
      </Modal>}
      {pending && <small className="saving">正在本地保存…</small>}
      {exitWarning && <Modal title="尚未保存" close={() => setExitWarning(false)}>
        <h2>还有修改未保存</h2><p>本地档案写入失败，直接退出会丢失最近的修改。</p>
        <div className="actions">
          <button className="primary" onClick={() => setExitWarning(false)}>继续编辑</button>
          <button onClick={() => getCurrentWindow().destroy()}>放弃修改并退出</button>
        </div>
      </Modal>}
    </main>
  </>
}

createRoot(document.getElementById("root")!).render(<App />)

