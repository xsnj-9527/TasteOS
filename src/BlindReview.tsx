import { useEffect, useState } from "react"
import { ChevronLeft, ChevronRight } from "lucide-react"
import { invoke } from "@tauri-apps/api/core"
import { Modal } from "./Modal"
import { thumb } from "./Detail"
import type { Piece } from "./collection"
import { Reading } from "./Reading"
import { compare, statistics, type Entry, type Review } from "./evaluation"

const source=(r:Entry)=>(r.provider==="deepseek"?"DeepSeek":"Ollama")+" · "+r.model+" · "+(r.revision || "版本未知")
const duration=(ms:number|null)=>ms===null ? "未知" : (ms/1000).toFixed(2)+" 秒"
const average=(list:number[])=>list.length ? duration(list.reduce((n,t)=>n+t,0)/list.length)+"（"+list.length+" 次）" : "暂无"
type SaveReview=(id:number,review:Review)=>Promise<void>
type Sample=Pick<Piece,"id"|"name"|"thumb">

function Rating({entry,label,revealed,save}:{
  entry:Entry,label:string,revealed:boolean,save:SaveReview
}){
  const [form,setForm]=useState(entry.review ?? {support:"",verdict:"",note:""})
  const [pending,setPending]=useState(false)
  const [error,setError]=useState("")
  const fields=entry.fields!
  const saved=entry.review && form.support===entry.review.support && form.verdict===entry.review.verdict && form.note===entry.review.note
  async function submit(){
    setPending(true);setError("")
    try{
      const review={...form,note:form.note.trim()}
      await save(entry.id,review)
      setForm(review)
    }catch(e){setError(String(e))}finally{setPending(false)}
  }
  return <section className="rating">
    <h3>观察 {label}</h3>
    {revealed && <small>{source(entry)}</small>}
    <Reading fields={fields} compact/>
    <fieldset disabled={pending} className="stack">
      <label>图像依据<select value={form.support} onChange={e=>setForm({...form,support:e.target.value})}>
        <option value="">请选择</option><option>有依据</option><option>依据不足</option><option>不确定</option>
      </select></label>
      <label>我的判断<select value={form.verdict} onChange={e=>setForm({...form,verdict:e.target.value})}>
        <option value="">请选择</option><option>确认</option><option>纠正</option><option>暂不判断</option>
      </select></label>
      <textarea rows={2} maxLength={500} aria-label={"评语 "+label} placeholder={form.verdict==="纠正" ? "请写下具体纠正内容" : "可选评语"} value={form.note} onChange={e=>setForm({...form,note:e.target.value})}/>
      <button className="outline-btn" onClick={submit} disabled={!!saved || !form.support || !form.verdict || (form.verdict==="纠正" && !form.note.trim())}>{saved ? "已保存 "+label : "保存评测 "+label}</button>
      {error && <p role="alert">{error}</p>}
    </fieldset>
  </section>
}

function Report({rows,items}:{rows:Entry[],items:Sample[]}){
  const batches=new Map<string,Entry>()
  for(const r of rows)if(r.batch!=="m2" && !batches.has(r.batch))batches.set(r.batch,r)
  return <div className="report stack">
    <small>当前范围的全部新尝试，含失败，排除缓存和 M2 旧记录。首张与后续请求分别取平均。费用按已返回用量和高峰价估算，缺失用量不按零计。</small>
    {statistics(rows).map(s=><section key={s.key}>
      <strong>{source(s.source)}</strong>
      <small>采样 v{s.source.sampler}　提示 v{s.source.prompt}　格式 v{s.source.schema}</small>
      <p>有效 {s.valid}/{s.count}　有依据 {s.reviewed ? s.support+"/"+s.reviewed : "未评"}　确认 {s.confirm}　纠正 {s.correct}　已评 {s.reviewed}/{s.valid}</p>
      <p>首张 {average(s.first)}　后续 {average(s.warm)}</p>
      <p>每百张 {s.cost===null ? "未知" : "约 ¥"+s.cost.toFixed(3)}　用量 {s.tokens===null ? "未知" : s.tokens+" tokens"}（{s.metered}/{s.count}）</p>
    </section>)}
    <strong>批次用时与历史记录</strong>
    <small>用时从授权起算，截止本范围在该批最后一次记录。仅查看部分作品时可能不含整批末尾。</small>
    {rows.map(r=><section key={r.id}>
      <strong>{items.find(w=>w.id===r.workId)?.name}　·　{r.created ? new Date(r.created*1000).toLocaleString() : r.batch==="m2" ? "M2 旧观察" : "时间未记录"}</strong>
      <small>{source(r)}　·　采样 v{r.sampler} / 提示 v{r.prompt} / 格式 v{r.schema}</small>
      {r.ms!==null && <small>批次 {r.batch.slice(0,8)}　第 {r.position} 张 · {duration(r.ms)}
        {batches.get(r.batch)===r && "　批次累计 "+duration(r.elapsedMs)}
        {r.usage && "　输入 "+(r.usage.input ?? "未知")+" / 输出 "+(r.usage.output ?? "未知")+" tokens"}</small>}
      {r.fields ? <Reading fields={r.fields} compact/> : <p className="accent">{r.error}</p>}
      {r.review && <small>{r.review.support} · {r.review.verdict}　{r.review.note}</small>}
    </section>)}
  </div>
}

export function BlindReview({items,close}:{items:Piece[],close:()=>void}){
  const [rows,setRows]=useState<Entry[]>()
  const [problem,setProblem]=useState("")
  useEffect(()=>{
    const ids=new Set(items.map(w=>w.id))
    invoke<Entry[]>("observation_history").then(data=>setRows(data.filter(r=>ids.has(r.workId)))).catch(e=>setProblem(String(e)))
  },[items])
  return <Modal large title="观察盲评" close={close}>
    {problem && <p className="evaluation" role="alert">{problem}</p>}
    {rows && <ReviewPanel items={items} initial={rows} image={thumb}
      persist={(id,review)=>invoke("review_observation",{id,...review})}/>}
  </Modal>
}

export function ReviewPanel<T extends Sample>({items,initial,image,persist}:{
  items:T[],initial:Entry[],image:(item:T)=>string|undefined,persist:SaveReview
}){
  const [rows,setRows]=useState(initial)
  const [index,setIndex]=useState(()=>{
    const todo=new Set(initial.filter(r=>r.fields && !r.review).map(r=>r.workId))
    const valid=new Set(initial.filter(r=>r.fields).map(r=>r.workId))
    return Math.max(0,items.filter(w=>valid.has(w.id)).findIndex(w=>todo.has(w.id)))
  })
  const [report,setReport]=useState(false)
  const [revealed,setRevealed]=useState(false)
  const [reverse]=useState(()=>items.map(()=>Math.random()<0.5))
  const ids=new Set(rows.filter(r=>r.fields).map(r=>r.workId))
  const list=items.filter(w=>ids.has(w.id))
  const item=list[index]
  const pair=compare(rows.filter(r=>r.workId===item?.id))
  if(reverse[index])pair.reverse()
  function move(delta:number){
    setIndex(index+delta);setRevealed(false)
  }
  async function save(id:number,review:Review){
    await persist(id,review)
    setRows(all=>all.map(r=>r.id===id ? {...r,review} : r))
  }
  return <div className="evaluation stack">
      <div className="actions">
        <h2>{report ? "统计与历史" : "观察盲评"}</h2>
        {!!rows.length && <button className="quiet" onClick={()=>setReport(!report)}>{report ? "返回盲评" : "查看统计与历史"}</button>}
        {!!rows.length && <small className="ml-auto">已评 {rows.filter(r=>r.review).length} / {rows.filter(r=>r.fields).length}</small>}
      </div>
      {report ? <Report rows={rows} items={items}/> : item ? <>
        <div className="actions">
          <button className="icon" aria-label="上一张评测" disabled={!index} onClick={()=>move(-1)}><ChevronLeft/></button>
          <span>{index+1} / {list.length}　{item.name}</span>
          <button className="icon" aria-label="下一张评测" disabled={index===list.length-1} onClick={()=>move(1)}><ChevronRight/></button>
          <button className="quiet ml-auto" onClick={()=>setRevealed(!revealed)}>{revealed ? "隐藏模型" : "揭示模型"}</button>
        </div>
        <div className="compare">
          <img src={image(item)} alt={item.name}/>
          {pair.map((entry,i)=><Rating key={entry.id} entry={entry} label={i ? "B" : "A"} revealed={revealed} save={save}/>)}
        </div>
        <small>{pair.length===2 ? "同图、同采样与任务版本，随机排列两组观察。" : "当前仅一组可比观察。用另一模型分析同一作品即可并排查看。"} 评测仅记录你对本次观察的判断，不写入个人偏好。请保存后再切换作品。</small>
      </> : <p>{rows.length ? "本次范围内没有有效观察，可在统计与历史中查看失败记录。" : "尚无观察。请先选择作品进行视觉分析。"}</p>}
    </div>
}
