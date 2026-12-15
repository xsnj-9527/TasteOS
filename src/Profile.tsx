import { useEffect, useMemo, useState } from "react"
import { ArrowLeft, ArrowRight, ArrowUpRight, Check, Undo2 } from "lucide-react"
import { invoke } from "@tauri-apps/api/core"
import { effective,wording,describe, discover, type Artwork, type Card, type Change, type Evidence, type Judgment, type Saved, type Source } from "./taste"
import { labels,names,type Feature } from "./observations"
import { Modal } from "./Modal"
import { thumb } from "./Detail"
import type { Piece } from "./collection"
import {Refine} from "./Calibration"
import {findings,isEngineeringRound,type Corpus,type Round,type StoreRound} from "./refine"
import "./profile.css"

const tabs={pending:"待确认",confirmed:"已确认",later:"已暂存",rejected:"已拒绝"}
type Tab=keyof typeof tabs
type View=Card & {record?:Saved}
const change:Change=(topic,previous,value)=>invoke("change_taste",{topic,previous,value})

export function Profile({items,back,openStudio}:{items:Piece[],back:()=>void,openStudio?:()=>void}){
  const [data,setData]=useState<[[Source[],Saved[]],Round[]]>()
  const [error,setError]=useState("")
  const works=useMemo(()=>items.map(w=>({...w,src:thumb(w)})),[items])
  useEffect(()=>{
    let active=true
    Promise.all([invoke<[Source[],Saved[]]>("taste_entries"),invoke<Round[]>("read_rounds")])
      .then(result=>{if(active)setData(result)}).catch(e=>{if(active)setError(String(e))})
    return ()=>{active=false}
  },[])
  if(!data)return <div className="empty">{error?<p role="alert">{error}</p>:"正在整理观察…"}
    <button className="quiet" onClick={back}>回到收藏</button></div>
  return <Portfolio works={works} history={data[0][0]} initial={data[0][1]} sessions={data[1]} store={data=>invoke("store_round",{data})} save={change} back={back} openStudio={openStudio}/>
}

type Props={sessions?:Round[],store?:StoreRound,startRefine?:boolean,corpus?:Corpus,works:Artwork[],history:Source[],initial:Saved[],save:Change,back?:()=>void,openStudio?:()=>void}
export function Portfolio({works,history,initial,save,back,openStudio,sessions=[],store,startRefine,corpus="personal"}:Props){
  const pool=useMemo(()=>discover(works,history),[works,history])
  const {cards,frequent,total,valid,sources,notes}=pool
  const [rounds,setRounds]=useState(sessions)
  const [refine,open]=useState<string|null>(startRefine?"":null)
  const [saved,setSaved]=useState(initial)
  const [tab,setTab]=useState<Tab>(()=>initial.some(r=>r.value.state==="confirmed")?"confirmed":"pending")
  const [selected,select]=useState("")
  const [message,notify]=useState("")
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState("")
  if(refine!==null&&store)return <Refine open={refine} corpus={corpus} pool={pool} saved={saved} rounds={rounds}
    back={()=>open(null)} save={async r=>{
      await store(r)
      setRounds(all=>[r,...all.filter(v=>v.id!==r.id)])
    }}/>
  const confirmed=rounds.filter(r=>!isEngineeringRound(r)).flatMap(r=>findings(r).filter(f=>r.decisions.some(d=>d.key===f.key&&d.state==="confirmed")).map(f=>({r,f})))
  const lists:Record<Tab,View[]>={pending:[],confirmed:[],later:[],rejected:[]}
  const recorded=new Set(saved.map(s=>s.topic))
  lists.pending=cards.filter(c=>!recorded.has(c.topic))
  for(const record of saved)lists[record.value.state].push({record,topic:record.topic,basis:record.value.basis})
  const list=lists[tab]
  const index=Math.max(0,list.findIndex(c=>c.topic===selected))
  const current=list[index]
  function navigate(to:Tab,topic=""){
    select(topic);setTab(to);setError("");notify("")
  }
  async function submit(value:Judgment|null){
    if(busy)return
    setBusy(true);setError("")
    try{
      const entries=await save(current.topic,current.record?.id??null,value)
      setSaved(entries)
      const state=entries.find(e=>e.topic===current.topic)?.value.state??"pending"
      navigate(state,current.topic)
      notify(!value?"已撤销上次操作":state==="rejected"?"已拒绝这项推断，未记为反感":state==="later"?"已暂存，未记为偏好":"已保存你的判断")
    }catch(e){setError(String(e))}
    finally{setBusy(false)}
  }
  return <div className="portfolio">
    <div className="title-row">
      <h1>我的品味<em>Taste</em></h1>
      <div className="actions"><small>全部收藏 {total} 件　 /　有效九维分析 {valid} 件</small>
      {openStudio&&<button className="outline-btn" onClick={openStudio}>进入创作室</button>}
      {store&&<button className="primary" onClick={()=>open("")}>偏好校准<ArrowUpRight/></button>}</div>
    </div>
    {!!confirmed.length&&<section className="ref-log">
      <small>已确认的比较取舍 · 点击回看或撤销</small>
      {confirmed.map(({r,f})=>{
        const note=r.decisions.find(d=>d.key===f.key)?.note
        return <button key={r.id+f.key} onClick={()=>open(r.id)}>{note||f.title}
          <small>{note?describe(f.key).medium+" · 仅说明 · ":""}{r.project||"不限项目"} ↗</small></button>
      })}
    </section>}
    <div className="folio-bar">
      {(Object.keys(tabs) as Tab[]).map(k=><button key={k} aria-pressed={tab===k}
        disabled={busy} onClick={()=>navigate(k)}>{tabs[k]} <span>{lists[k].length}</span></button>)}
      {list.length>1 && <div className="folio-turn">
        <button className="icon" disabled={busy||!index} aria-label="上一条" onClick={()=>navigate(tab,list[index-1].topic)}><ArrowLeft/></button>
        {index+1} / {list.length}
        <button className="icon" disabled={busy||index===list.length-1} aria-label="下一条" onClick={()=>navigate(tab,list[index+1].topic)}><ArrowRight/></button>
      </div>}
    </div>
    {message && <div role="status" className="folio-notice">{message}</div>}
    {current ? <Leaf key={current.topic+"-"+current.record?.id} card={current} sources={sources}
      busy={busy} error={error} submit={submit}/> :
      <div className="empty">
        <h2>{tab==="pending"?"暂时没有待确认的发现":"这里还没有记录"}</h2>
        <p>{tab!=="pending"?"你可以先查看待确认的收藏共性。":
          !valid?"回到收藏，选择不同作品进行九维分析。旧版观察仍保留在历史中。":
          cards.length?"已有的发现都处理过了，可以在其他栏目修改或撤销。":
          "同一种媒介至少需要 5 件可比较的作品。相似的素材或不足的证据不会自动变成偏好。"}</p>
        {tab!=="pending"?<button className="outline-btn" onClick={()=>navigate("pending")}>查看待确认</button>:
          back && <button className="outline-btn" onClick={back}>回到收藏</button>}
      </div>}
    {tab==="pending" && <div className="folio-notes">
      {!!frequent.length && <details><summary>待验证的高频线索 · {frequent.length}</summary>
        <small>超过 85% 的重复出现可能源于选材。需要有可比的相反样本才能检验。</small>
        {frequent.map(({topic,basis})=>{const {medium,label}=describe(topic)
          return <p key={topic}>{medium} · {label}　{basis.support.length} / {basis.applicable}</p>})}
      </details>}
      {notes.map(note=><small key={note}>{note}</small>)}
      <small>每件作品只取最近一次有效的兼容观察。无法判断、已纠正和不适用的记录不参与对应比较。</small>
    </div>}
    {list.length>1 && <div className="folio-index">
      <h2>本栏目录</h2>
      {list.map((c,i)=>{
        const {medium,axis,label}=describe(c.topic)
        return <button key={c.topic} disabled={busy} aria-current={index===i?"true":undefined}
          onClick={()=>{navigate(tab,c.topic);window.scrollTo(0,0)}}>
          <small>{String(i+1).padStart(2,"0")}　{medium} / {names[axis]}</small>
          <span>{c.record?.value.text??label}</span><ArrowUpRight/>
        </button>
      })}
    </div>}
  </div>
}

type LeafProps={card:View,sources:Map<number,Evidence>,busy:boolean,error:string,submit:(v:Judgment|null)=>Promise<void>}
function Leaf({card,sources,busy,error,submit}:LeafProps){
  const {basis,topic,record}=card
  const {medium,axis,label}=describe(topic)
  const {total,valid,applicable,support,conflicts}=basis
  const state=record?.value.state
  const initialDirection:ReturnType<typeof effective>=record?effective(topic,record.value,record.value.project):"prefer"
  const [direction,setDirection]=useState<ReturnType<typeof effective>>(initialDirection)
  const [edit,setEdit]=useState(false)
  const [zoom,setZoom]=useState<Evidence>()
  const [text,setText]=useState(record?.value.text??("我喜欢"+medium+"中的"+label))
  const [project,setProject]=useState(record?.value.project??"")
  const [limited,limit]=useState(!!project)
  const examples=support.map(id=>sources.get(id)).filter((r):r is Evidence=>!!r)
  const pictures=examples.filter(r=>r.work.src).slice(0,3)
  const missing=support.length+conflicts.length-examples.length-conflicts.filter(id=>sources.has(id)).length
  const scope=record?.value.project
  function cancel(){
    if(busy)return
    setText(record?.value.text??("我喜欢"+medium+"中的"+label))
    setDirection(initialDirection);setProject(scope??"");limit(!!scope);setEdit(false)
  }
  function decide(state:Judgment["state"]){
    void submit({state,basis,direction:state==="confirmed"?direction:"note",text:text.trim(),project:limited?project.trim():""})
  }
  function evidence(ids:number[]){
    return ids.map(id=>{
      const row=sources.get(id)
      if(!row)return <small key={id}>原观察 #{id} 已移出</small>
      const f=row.fields[axis]
      return <button key={id} onClick={()=>setZoom(row)}>
        {row.work.src && <img loading="lazy" src={row.work.src} alt=""/>}
        <span><strong>{row.work.name}</strong><small>{labels(row.fields,axis).join(" · ")}　/　{f.area}</small>
          {f.evidence}<small>{row.model} · v{row.schema} · 观察 #{id}{!!row.archived && " · 历史版本"}</small></span>
      </button>
    })
  }
  return <>
    <section className="folio-leaf" data-topic={topic}>
      <div>
        {pictures.length>0?<div className={"folio-art art-"+pictures.length}>
          {pictures.map(r=><button key={r.id} aria-label={"放大 "+r.work.name} onClick={()=>setZoom(r)}>
            <img src={r.work.src} alt={r.work.name}/></button>)}
        </div>:<p>代表图已不可用，保留原有判断。</p>}
        {!!pictures.length && <div className="folio-caption"><small>支持这项观察的作品　·　点击放大</small>
          <span className="palette">{pictures[0].work.colors.map(c=><span key={c} title={c} style={{backgroundColor:c}}/>)}</span>
        </div>}
      </div>
      <div className="folio-copy">
        <small className="accent">{medium}　 /　 {names[axis]}　 ·　 {state?tabs[state]:"收藏共性"}</small>
        <h2>{state==="confirmed"?text:medium+"中的"+label}</h2>
        {state==="confirmed" && <small>{initialDirection==="prefer"?"明确喜欢":initialDirection==="avoid"?"明确回避":"自定义说明 · 不计偏好方向"}</small>}
        {record && <p>仅限{medium}{scope?" · 项目「"+scope+"」":""}　<small>{new Date(record.saved*1000).toLocaleDateString("zh-CN")}</small></p>}
        <p>{record?"记录时，":""}{applicable} 件适用作品里，{support.length} 件出现「{label}」。{conflicts.length?conflicts.length+" 件有相反特征。":"没有观察到明确相反的特征。"}
          {applicable>support.length+conflicts.length && "其余 "+(applicable-support.length-conflicts.length)+" 件未计为冲突。"}</p>
        <small>收藏 {total}　有效分析 {valid}　适用 {applicable}　支持 {support.length}</small>
        {examples[0] && <blockquote><small>{axis==="mood"?"模型推断 · 情绪解读":"模型观察"}　/　{examples[0].work.name}</small>
          <p>{examples[0].fields[axis].evidence}</p></blockquote>}
        {missing>0 && <small>{missing} 条原始依据已不可用，统计保留记录时的数值。</small>}
        {record && [...support,...conflicts].some(id=>sources.get(id)?.archived) &&
          <small>部分作品已有新观察。这里保留判断时的证据与范围。</small>}
        {!state && <strong>你在意的是「{label}」吗？</strong>}
        {state && state!=="confirmed" && <p>{state==="rejected"?"你拒绝了":"你暂存了"}「{text}」。这条记录不计入已确认偏好。</p>}
        <div className="actions">
          <button className="primary" disabled={busy} onClick={()=>setEdit(true)}>{record?"修改判断":"确认或修改"}<ArrowUpRight/></button>
          {state!=="later" && <button disabled={busy} className="quiet" onClick={()=>decide("later")}>暂存</button>}
          {state!=="rejected" && <button disabled={busy} className="quiet" onClick={()=>decide("rejected")}>拒绝推断</button>}
          {record && <button className="quiet" disabled={busy} onClick={()=>void submit(null)}><Undo2/>撤销</button>}
        </div>
        {error&&!edit&&<p role="alert">{error}</p>}
      </div>
    </section>
    <details className="folio-proof">
      <summary>逐件查看依据　 <small>支持 {support.length}　 /　 冲突 {conflicts.length}</small></summary>
      <p>适用范围为载体明确的{medium}，且「{names[axis]}」有明确观察。冲突仅表示画面特征相反。</p>
      <div><div><h2>支持证据</h2>{evidence(support)}</div>
        <div><h2>冲突证据</h2>{conflicts.length?evidence(conflicts):<p>暂无明确反例。</p>}</div></div>
    </details>
    {edit && <Modal title="记录我的判断" close={cancel}>
      <h2>记录我的判断</h2>
      <small>仅修改{medium}的「{names[axis]} · {label}」，其他特征保持原样。</small>
      <label className="field">偏好方向<select value={direction} disabled={axis==="mood"} onChange={e=>{
        const d=e.target.value as typeof direction
        setDirection(d)
        if(d!=="note")setText(wording(topic,d))
      }}>
        <option value="prefer">喜欢</option><option value="avoid">回避</option><option value="note">只作说明</option>
      </select></label>
      <small>编辑文字后只作说明。选定喜欢或回避将替换为标准表述，限于下方范围。</small>
      <label className="field">我的偏好<textarea maxLength={240} className="folio-input" value={text} onChange={e=>{setText(e.target.value);setDirection('note')}}/></label>
      <label><input type="checkbox" checked={limited} onChange={e=>limit(e.target.checked)}/>只用于指定项目</label>
      {limited && <label className="field">项目名称<input value={project} maxLength={60} onChange={e=>setProject(e.target.value)}/></label>}
      <small>保存范围　{medium} · {limited?project.trim()||"请填写项目":"不限项目"}</small>
      {error&&<p role="alert">{error}</p>}
      <div className="actions">
        <button className="primary" disabled={busy||!text.trim()||(limited&&!project.trim())} onClick={()=>decide("confirmed")}><Check/>确认保存</button>
        <button className="quiet" disabled={busy} onClick={cancel}>取消</button>
      </div>
    </Modal>}
    {zoom && <Zoom row={zoom} axis={axis} close={()=>setZoom(undefined)}/>}
  </>
}

function Zoom({row,axis,close}:{row:Evidence,axis:Feature,close:()=>void}){
  const f=row.fields[axis]
  return <Modal title="画面证据" large close={close}><div className="folio-zoom">
    {row.work.src && <img src={row.work.src} alt={row.work.name}/>}
    <small>{row.work.name}　/　{f.area}　/　{row.model} · 观察 #{row.id}</small><p>{f.evidence}</p>
  </div></Modal>
}
