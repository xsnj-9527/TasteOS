import { useState, useEffect, useEffectEvent, useRef, type ReactNode } from "react"
import { invoke } from "@tauri-apps/api/core"
import { getCurrentWebview } from "@tauri-apps/api/webview"
import { ArrowUpRight, Check, ClipboardPaste, FileWarning, FolderOpen, GalleryHorizontalEnd, ImagePlus,
  PenLine, RefreshCw, ScanEye, Search, Settings2, Columns2, Trash2, X, Heart } from "lucide-react"
import { Profile } from "./Profile"
import { Studio } from "./StudioView"
import { initialChoice, Models, remember, type Choice, type Config } from "./Models"
import { BlindReview } from "./BlindReview"
import { grouped, matches, uniqueWorks, type Group, type Piece } from "./collection"
import { caption, dimensions, names } from "./observations"
import { works } from "./model"
import { Detail, thumb } from "./Detail"
import { Modal } from "./Modal"

type Job = {kind:"导入" | "分析",total:number,done:number,failed:number,skipped:number,cancelled?:boolean}
type Imported = { item:Piece, duplicate:boolean }

const mimeExt=(type:string)=>{
  if(type.includes("jpeg")||type.includes("jpg"))return "jpg"
  if(type.includes("webp"))return "webp"
  if(type.includes("gif"))return "gif"
  if(type.includes("bmp"))return "bmp"
  return "png"
}

export function Personal({logo,showDemo}:{logo:ReactNode,showDemo:()=>void}){
  const [items,setItems]=useState<Piece[]>([])
  const [view,setView]=useState<"collection"|"taste"|"studio">("collection")
  const [loaded,setLoaded]=useState(false)
  const [drag,setDrag]=useState(false)
  const [busy,setBusy]=useState(false)
  const [job,setJob]=useState<Job>()
  const [error,setError]=useState("")
  const [filter,setFilter]=useState("all")
  const [search,setSearch]=useState("")
  const [group,setGroup]=useState<Group>("all")
  const [category,setCategory]=useState("")
  const [picked,setPicked]=useState<number[]>([])
  const [opened,setOpened]=useState<number>()
  const [scope,setScope]=useState<Piece[]>([])
  const [choice,setChoice]=useState(initialChoice)
  const [settings,setSettings]=useState(false)
  const [evaluating,setEvaluating]=useState<Piece[]>([])
  const [removing,setRemoving]=useState<Piece[]>([])
  const stop=useRef(false)
  const running=useRef(false)
  const active=items.find(w=>w.id===opened)
  const groups=grouped(items.filter(w=>matches(w,filter,search)),group)
  const shown=groups.filter(([key])=>!category || category===key)
  const visible=uniqueWorks(shown)
  const selected=items.filter(w=>picked.includes(w.id))
  const analyzable=(selected.length ? selected : visible).filter(w=>w.thumb)
  const count=items.filter(w=>w.vision).length
  const failed=items.filter(w=>w.issue || w.visionError).length

  function resetFilters(){
    setSearch("");setFilter("all");setCategory("");setPicked([])
  }
  function change(work:Piece){
    setItems(all=>[work,...all.filter(w=>w.id!==work.id)].sort((a,b)=>b.id-a.id))
  }
  async function refresh(){
    try{setItems(await invoke<Piece[]>("list_images"));setError("")}
    catch(e){setError(String(e))}
    finally{setLoaded(true)}
  }
  useEffect(()=>{void refresh()},[])

  async function run(task:()=>Promise<void>){
    if(running.current)return
    running.current=true
    setBusy(true);setError("");setJob(undefined);stop.current=false
    try{await task()}
    catch(e){setError(String(e))}
    finally{running.current=false;setBusy(false)}
  }

  async function batch<T>(kind:Job["kind"], list:T[], skipped:number, operation:(entry:T)=>Promise<"done"|"failed"|"skipped">){
    const state:Job={kind,total:list.length+skipped,done:0,failed:0,skipped}
    setJob({...state})
    for(const entry of list){
      if(stop.current){state.cancelled=true;setJob({...state});break}
      try{state[await operation(entry)]++}
      catch(e){state.failed++;setError(String(e))}
      if(stop.current)state.cancelled=true
      setJob({...state})
    }
  }

  function importFiles(mode:"folder"|"files"|"drop",drop?:string[]){
    void run(async()=>{
      const paths=drop ?? await invoke<string[]>("pick_images",{mode})
      if(!paths.length)return
      const {files,skipped}=await invoke<{files:string[],skipped:number}>("scan_images",{paths})
      if(!files.length){setError("没有找到可导入的图片，请检查格式和文件夹权限。");return}
      resetFilters()
      await batch("导入",files,skipped,async path=>{
        const {item,duplicate}=await invoke<Imported>("import_image",{path,retry:null})
        change(item)
        return duplicate ? "skipped" : item.issue ? "failed" : "done"
      })
      setItems(await invoke<Piece[]>("list_images"))
    })
  }
  function importClipboard(files:Blob[]){
    if(!files.length)return
    void run(async()=>{
      const entries=await Promise.all(files.map(async blob=>({
        bytes:Array.from(new Uint8Array(await blob.arrayBuffer())),
        ext:mimeExt(blob.type),
      })))
      resetFilters()
      await batch("导入",entries,0,async ({bytes,ext})=>{
        const {item,duplicate}=await invoke<Imported>("import_clipboard_image",{bytes,ext})
        change(item)
        return duplicate ? "skipped" : item.issue ? "failed" : "done"
      })
      setItems(await invoke<Piece[]>("list_images"))
    })
  }
  async function pasteFromClipboard(){
    setError("")
    if(!navigator.clipboard?.read){
      setError("当前环境不支持直接读取剪贴板，请直接按 Ctrl+V 粘贴图片。")
      return
    }
    try{
      const records=await navigator.clipboard.read()
      const images:Blob[]=[]
      for(const item of records){
        const type=item.types.find(t=>t.startsWith("image/"))
        if(type){
          const blob=await item.getType(type)
          if(blob.size>0 && blob.size<=64*1024*1024)images.push(blob)
        }
      }
      if(!images.length){
        setError("剪贴板中未检测到图片，可先复制图片或截图后按 Ctrl+V 粘贴。")
        return
      }
      importClipboard(images)
    }catch{
      setError("无法读取剪贴板图片，请点击空白处后直接按 Ctrl+V 粘贴。")
    }
  }
  const onPaste=useEffectEvent((e:ClipboardEvent)=>{
    if(view!=="collection" || busy || document.querySelector("dialog[open]"))return
    const active=document.activeElement as HTMLElement|null
    if(active && (["INPUT","TEXTAREA"].includes(active.tagName) || active.isContentEditable))return
    const blobs:Blob[]=[]
    for(const item of Array.from(e.clipboardData?.items??[])){
      if(item.kind==="file" && item.type.startsWith("image/")){
        const file=item.getAsFile()
        if(file && file.size>0 && file.size<=64*1024*1024)blobs.push(file)
      }
    }
    if(!blobs.length){
      for(const file of Array.from(e.clipboardData?.files??[])){
        if(file.type.startsWith("image/") && file.size>0 && file.size<=64*1024*1024)blobs.push(file)
      }
    }
    if(!blobs.length)return
    e.preventDefault()
    importClipboard(blobs)
  })
  const onDrop=useEffectEvent((paths:string[])=>{
    setDrag(false)
    if(view==="collection" && !busy && !document.querySelector("dialog[open]"))importFiles("drop",paths)
  })
  useEffect(()=>{
    const events=getCurrentWebview().onDragDropEvent(({payload})=>{
      if(payload.type==="enter")setDrag(true)
      if(payload.type==="leave")setDrag(false)
      if(payload.type==="drop")onDrop(payload.paths)
    })
    const handlePaste=(e:ClipboardEvent)=>onPaste(e)
    const revoke=()=>{void invoke("revoke_batch").catch(()=>{})}
    window.addEventListener("paste",handlePaste)
    window.addEventListener("pagehide",revoke)
    return ()=>{
      window.removeEventListener("paste",handlePaste)
      window.removeEventListener("pagehide",revoke)
      revoke()
      void events.then(unlisten=>unlisten())
    }
  },[])

  function saveChoice(value:Choice){
    setChoice(value)
    remember(value)
  }
  function analyze(config:Config,budget:number){
    const targets=scope
    setScope([]);setOpened(undefined);resetFilters()
    void run(async()=>{
      const token=await invoke<string>("begin_batch",{config,budget,confirmed:true,
        targets:targets.map(({id,hash})=>({id,hash}))})
      try{
        await batch("分析",targets,0,async ({id})=>{
          const result=await invoke<Piece>("analyze_image",{id,token})
          change(result)
          return result.visionError ? "failed" : "done"
        })
      }finally{await invoke("revoke_batch")}
    })
  }
  function remove(){
    const list=removing
    setRemoving([]);setOpened(undefined);setPicked([]);setCategory("")
    void run(async()=>{
      for(const item of list){
        await invoke("remove_image",{id:item.id})
        setItems(all=>all.filter(w=>w.id!==item.id))
      }
    })
  }
  const imports=<div className="actions import-actions">
    <button className="outline-btn" disabled={busy} title="从剪贴板粘贴图片 (Ctrl+V)" onClick={()=>void pasteFromClipboard()}><ClipboardPaste/>粘贴图片</button>
    <button className="outline-btn" disabled={busy} onClick={()=>importFiles("folder")}><FolderOpen/>选择文件夹</button>
    <button className="primary" disabled={busy} onClick={()=>importFiles("files")}><ImagePlus/>导入图片</button>
  </div>
  return <>
    <header><div className="bar personal-bar">
      {logo}
      <nav><button aria-current={view==="collection"?"page":undefined} onClick={()=>{setView("collection");resetFilters()}}><GalleryHorizontalEnd/>我的收藏</button>
        <button disabled={busy||!loaded} aria-current={view==="taste"?"page":undefined} onClick={()=>setView("taste")}><Heart/>我的品味</button>
        <button disabled={busy||!loaded} aria-current={view==="studio"?"page":undefined} onClick={()=>setView("studio")}><PenLine/>创作室</button>
        <button disabled={busy} onClick={showDemo}>示例体验<ArrowUpRight/></button>
      </nav>
      <button className="quiet justify-self-end" disabled={busy} onClick={()=>setSettings(true)}><Settings2/>模型设置</button>
    </div></header>
    <main className="personal">
      {view==="taste" ? <Profile items={items} back={()=>setView("collection")} openStudio={()=>setView("studio")}/> :
        view==="studio" ? <Studio items={items} back={()=>setView("collection")}/> : <>
      <div className="title-row">
        <h1>我的收藏<em>Collection</em></h1>
        {items.length>0 ? imports : <small>支持 JPG、PNG、WebP、GIF、BMP</small>}
      </div>
      {error && <div role="alert">{error}　<button onClick={()=>setError("")}>关闭</button>
        {!items.length && <button className="ml-4" onClick={refresh}>刷新</button>}</div>}
      {job && <div className="progress-row" role="status">
        <strong>{job.kind}{busy ? "中" : job.cancelled ? "已停止" : "完成"}</strong>
        <span>{job.done} 成功　{job.failed} 失败　{job.skipped} 跳过{job.kind==="导入" && job.skipped ? "（重复或不支持）" : ""}</span>
        {busy && <progress max={job.total} value={job.done+job.skipped+job.failed}/>}
        {busy ? <button className="quiet" onClick={()=>{
          stop.current=true
          if(job.kind==="分析")void invoke("revoke_batch").catch(e=>setError(String(e)))
        }}>完成当前项后停止</button> :
          <button className="icon" aria-label="收起进度" onClick={()=>setJob(undefined)}><X/></button>}
      </div>}
      {loaded && !items.length && <div className="welcome">
        <div>
          <h2>把喜欢的图片拖到这里</h2>
          <p>从一张图开始，选取文件夹，或按 Ctrl+V 粘贴剪贴板截图。<br/>图片留在原处，缩略图和色板保存在本机。</p>
          {imports}
          <button disabled={busy} className="quiet" onClick={showDemo}>体验示例收藏<ArrowUpRight/></button>
        </div>
        <button className="print-stack" disabled={busy} onClick={showDemo} aria-label="浏览三张示例海报">
          {works.map(w=><img key={w.id} src={"/art/"+w.id+".jpg"} alt="" />)}
          <span>示例收藏 · 印刷海报</span>
        </button>
      </div>}
      {!!items.length && <>
        <div className="filters">
          <label className="search"><Search/><input aria-label="搜索作品" placeholder="名称、备注或特征" value={search}
            onChange={e=>{setSearch(e.target.value);setCategory("");setPicked([])}}/></label>
          <select aria-label="筛选作品" value={filter} onChange={e=>{setFilter(e.target.value);setCategory("");setPicked([])}}>
            <option value="all">全部作品 · {items.length}</option>
            <option value="recent">近 7 天添加</option>
            <option value="local">仅本地取色</option>
            <option value="done">已分析 · {count}</option>
            <option value="failed">需处理 · {failed}</option>
          </select>
          <select aria-label="特征分组" value={group} onChange={e=>{setGroup(e.target.value as Group);setCategory("");setPicked([])}}>
            <option value="all">不分组</option><option value="color">按主色</option>
            {dimensions.map(key=><option value={key==="color"?"colorRelation":key} key={key}>
              按{key==="medium"?"媒介":key==="color"?"色彩关系":names[key]}</option>)}
            <option value="materials">按内嵌素材</option>
            <option value="inner">按次要轮廓</option>
          </select>
          <button className="icon" disabled={busy} title="刷新原图状态" onClick={()=>void run(refresh)}><RefreshCw/></button>
          <button className="outline-btn ml-auto" disabled={busy || !analyzable.length} onClick={()=>setScope(analyzable)}>
            <ScanEye/>视觉分析{analyzable.length ? " · "+analyzable.length : ""}
          </button>
        </div>
        {group!=="all" && <div className="categories">
          <button aria-pressed={!category} onClick={()=>{setCategory("");setPicked([])}}>全部</button>
          {groups.map(([key,values])=><button key={key} aria-pressed={category===key}
            onClick={()=>{setCategory(key);setPicked([])}}>{key} {values.length}</button>)}
        </div>}
        <div className="selection">
          <label><input type="checkbox" disabled={busy || !visible.length} checked={!!visible.length && picked.length===visible.length}
            onChange={e=>setPicked(e.target.checked ? visible.map(w=>w.id) : [])}/>
            {picked.length ? "已选 "+picked.length+" 件" : "全选"}</label>
          {picked.length ? <button className="quiet" disabled={busy} onClick={()=>setRemoving(selected)}><Trash2/>移出收藏</button> :
            <small>{visible.length} 件作品　·　{visible.filter(w=>w.vision).length} 件已分析</small>}
          {!category && shown.reduce((n,[,list])=>n+list.length,0)>visible.length && <small>同一作品可出现在多组，合计已去重</small>}
          {group==="mood" && <small>情绪为模型解读</small>}
          <button className="quiet ml-auto" disabled={busy || !analyzable.length} onClick={()=>setEvaluating(analyzable)}><Columns2/>观察盲评</button>
        </div>
        {!visible.length && <div className="empty"><p>没有符合条件的作品</p><button className="quiet" onClick={resetFilters}>清除筛选</button></div>}
        {shown.map(([key,list])=><section key={key}>
          {group!=="all" && <h2 className="group-name">{key} <small>{list.length} 件</small></h2>}
          <div className={list.length<=3 ? "masonry single-row" : "masonry"}>{list.map(item=><article key={item.id}>
            <button className="piece" aria-label={"查看 "+item.name} onClick={()=>setOpened(item.id)}>
              {item.thumb ? <img src={thumb(item)} loading="lazy" width={item.width} height={item.height} alt={item.name}/> :
                <span className="broken"><FileWarning/>待恢复</span>}
              <div><span title={item.name}>{item.name}</span>
                <span className="palette">{item.colors.map(c=><span key={c} title={c} style={{backgroundColor:c}}/>)}</span>
              </div>
              {item.issue || item.visionError ? <small className="accent">{item.issue || item.visionError}</small> :
                item.vision && <small><Check/>{caption(item.vision.fields)}</small>}
            </button>
            <input type="checkbox" aria-label={"选择 "+item.name} disabled={busy} checked={picked.includes(item.id)}
              onChange={e=>setPicked(e.target.checked ? [...picked,item.id] : picked.filter(id=>id!==item.id))}/>
          </article>)}</div>
        </section>)}
      </>}
      {active && <Detail key={active.id} item={active} change={change} close={()=>setOpened(undefined)}
        disabled={busy} analyze={()=>setScope([active])} remove={()=>setRemoving([active])} compare={()=>setEvaluating([active])}
        move={visible.length>1 ? delta=>setOpened(visible[(visible.indexOf(active)+delta+visible.length)%visible.length].id) : undefined}/>}
      {!!scope.length && <Models initial={choice} save={saveChoice} close={()=>setScope([])} batch={{items:scope,confirm:analyze}}/>}
      {!!evaluating.length && <BlindReview items={evaluating} close={()=>setEvaluating([])}/>}
      {!!removing.length && <Modal title="移出收藏" close={()=>setRemoving([])}>
        <h2>移出 {removing.length} 件作品？</h2><p>移除收藏记录、缩略图、备注和分析结果，保留磁盘原图和你的品味判断。档案中将无法回看这些作品的证据。移出不会计为反感。</p>
        <div className="actions"><button className="primary" onClick={remove}>确认移出</button>
        <button className="quiet" onClick={()=>setRemoving([])}>取消</button></div>
      </Modal>}
      {drag && !busy && <div className="drop-overlay">松开以添加到我的收藏</div>}
      </>}
      {settings && <Models initial={choice} save={saveChoice} close={()=>setSettings(false)}/>}
    </main>
  </>
}
