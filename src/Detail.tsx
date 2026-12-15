import { useEffect, useState } from "react"
import { convertFileSrc, invoke } from "@tauri-apps/api/core"
import { Check, ChevronLeft, ChevronRight, FileImage, ScanEye, Trash2 } from "lucide-react"
import type { Piece } from "./collection"
import { Reading } from "./Reading"
import { Modal } from "./Modal"

export const thumb = (item:Piece) => item.thumb ? convertFileSrc(item.thumb) : undefined

type Props = {
  disabled:boolean
  item:Piece
  change:(value:Piece)=>void
  close:()=>void
  remove:()=>void
  analyze:()=>void
  compare:()=>void
  move?: (offset:number)=>void
}

export function Detail({item,change,close,remove,analyze,compare,move,disabled}:Props) {
  const [preview,setPreview]=useState<string>()
  const [problem,setProblem]=useState("")
  const [note,setNote]=useState(item.note)
  const [busy,setBusy]=useState(false)
  const [hint,setHint]=useState("")
  const observation = item.vision
  useEffect(()=>{
    let ignore=false
    if(item.thumb && !item.issue) invoke<string>("preview_image",{id:item.id})
      .then(src=>{if(!ignore)setPreview(src)})
      .catch(e=>{if(!ignore)setProblem(String(e))})
    return ()=>{ignore=true}
  },[item.id,item.path,item.issue,item.thumb])
  useEffect(()=>{
    const key=(e:KeyboardEvent)=>{
      if(busy || e.target instanceof HTMLTextAreaElement || document.querySelectorAll("dialog[open]").length>1) return
      if(e.key==="ArrowRight") move?.(1)
      if(e.key==="ArrowLeft") move?.(-1)
    }
    window.addEventListener("keydown",key)
    return ()=>window.removeEventListener("keydown",key)
  },[move,busy])
  async function act(task:()=>Promise<void>){
    setBusy(true)
    setHint("")
    try {await task()} catch(e){setHint(String(e))} finally{setBusy(false)}
  }
  async function repair(locate:boolean){
    const path=locate ? (await invoke<string[]>("pick_images",{mode:"locate"}))[0] : item.path
    if(!path)return
    const result=await invoke<{item:Piece}>("import_image",{path,retry:item.id})
    setPreview(undefined)
    setProblem("")
    change(result.item)
    setHint("原图已关联")
  }
  return <Modal large title="作品详情" close={()=>{if(!busy)close()}}>
    <div className="detail">
      <div className="enlarge">
        {item.thumb ? <img src={preview || thumb(item)} alt={item.name}/> : <FileImage size={64} />}
        {move && <>
          <button disabled={busy} className="icon" aria-label="上一件" onClick={()=>move(-1)}><ChevronLeft/></button>
          <button disabled={busy} className="icon" aria-label="下一件" onClick={()=>move(1)}><ChevronRight/></button>
        </>}
      </div>
      <aside><fieldset disabled={disabled}>
        <small>我的收藏　/　{item.width ? item.width+" × "+item.height : "待恢复"}</small>
        <h2>{item.name}</h2>
        <small className="path" title={item.path}>{item.path}</small>
        {(item.issue || problem) && <section>
          <p className="accent">{item.issue || problem}</p>
          <div className="actions">
            <button className="quiet" disabled={busy} onClick={()=>act(()=>repair(false))}>重试导入</button>
            <button className="quiet" disabled={busy} onClick={()=>act(()=>repair(true))}>重新定位</button>
          </div>
        </section>}
        {!!item.colors.length && <section><strong>本地取色</strong>
          <div className="sampled">{item.colors.map(c=><button title={"复制 "+c} key={c} onClick={()=>act(async()=>{
            await navigator.clipboard.writeText(c);setHint("已复制 "+c)
          })}><span style={{backgroundColor:c}}/>{c}</button>)}</div>
        </section>}
        {item.thumb && <section>
          <strong>画面观察</strong>
          {observation ? <>
            <Reading fields={observation.fields}/>
            <small>{observation.provider==="deepseek" ? "DeepSeek" : "Ollama"} · {observation.model} · {(observation.provider==="deepseek" ? observation.digest : observation.digest.slice(0,8)) || "版本未知"} · v{observation.version}</small>
          </> : !item.visionError && <p>尚未分析。每批都需要你确认。</p>}
          {item.visionError && <p className="accent">{item.visionError}</p>}
          <div className="actions">
            <button className="quiet" disabled={busy} onClick={analyze}><ScanEye/>{item.visionError ? "重试分析" : "视觉分析"}</button>
            {(observation || item.visionError) && <button className="quiet" disabled={busy} onClick={compare}>对比与历史</button>}
          </div>
        </section>}
        <section><label className="field">我的备注<textarea maxLength={1000} rows={3} placeholder="记下收藏它的原因…" value={note}
          onChange={e=>setNote(e.target.value)}/></label>
          <button className="quiet" disabled={busy || note===item.note} onClick={()=>act(async()=>{
            change(await invoke<Piece>("save_note",{id:item.id,note}));setHint("备注已保存")
          })}><Check/>保存备注</button>
        </section>
        {hint && <p className="detail-hint" role="status">{hint}</p>}
        <button className="quiet" disabled={busy} onClick={remove}><Trash2/>移出收藏</button>
      </fieldset></aside>
    </div>
  </Modal>
}
