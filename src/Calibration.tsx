import {useEffect,useMemo,useState} from "react"
import {ArrowLeft,ArrowRight,Check,Undo2} from "lucide-react"
import {active,answers,answer,begin,findings,limit,options,undo,type Choice,type Pair,type Pool,type Round,type StoreRound} from "./refine"
import {describe,type Saved} from "./taste"
import {names} from "./observations"
import {Modal} from "./Modal"
import "./refine.css"

type Props={pool:Pool,saved:Saved[],rounds:Round[],save:StoreRound,back:()=>void,open:string}
const keys:Record<string,Choice>={ArrowLeft:"left",ArrowRight:"right",b:"both",n:"neither",s:"skip"}
const shortcuts={left:"←",right:"→",both:"B",neither:"N",skip:"S"}
const medium=(p:Pair)=>describe([p.medium,p.axis,p.left.tag].join("/")).medium
const scope=(r:Round)=>r.project||"不限项目"
export function Refine({pool,saved,rounds,save,back,open}:Props){
  const [selected,select]=useState(open)
  const [project,setProject]=useState("")
  const [busy,lock]=useState(false)
  const [error,setError]=useState("")
  const round=rounds.find(r=>r.id===selected)
  const [edit,setEdit]=useState("")
  const [note,setNote]=useState("")
  const context=round?.project??project.trim()
  const decisions=useMemo(()=>rounds.filter(r=>r.decisions.length>0),[rounds])
  const list=useMemo(()=>options(pool,saved,context,decisions),[pool,saved,context,decisions])
  const votes=round?active(round):[]
  const q=round?.current
  const canUndo=!!votes.length && !round?.decisions.some(d=>d.state==="confirmed")
  const available=q&&[q.left,q.right].every(s=>pool.sources.get(s.observation)?.work.src)
  async function persist(next:Round){
    if(busy)return
    lock(true);setError("")
    try{await save(next);select(next.id);setEdit("");window.scrollTo(0,0)}
    catch(e){setError("未能保存，原记录保持不变。"+String(e))}
    finally{lock(false)}
  }
  function act(c:Choice){
    if(round&&available&&!busy)void persist(answer(round,c,list,rounds))
  }
  useEffect(()=>{
    function key(e:KeyboardEvent){
      if(!round||e.repeat||busy||e.altKey||e.metaKey||e.ctrlKey||document.querySelector("dialog[open]"))return
      const k=e.key.length===1?e.key.toLowerCase():e.key
      if(k==="z"&&canUndo){e.preventDefault();void persist(undo(round))}
      else if(q&&Object.hasOwn(keys,k)){e.preventDefault();act(keys[k])}
    }
    window.addEventListener("keydown",key)
    return ()=>window.removeEventListener("keydown",key)
  })
  const prev=()=>{select("");setError("");window.scrollTo(0,0)}
  const rewind=round&&<button className="quiet" disabled={!canUndo||busy} onClick={()=>void persist(undo(round))}><Undo2/>撤销选择 <kbd>Z</kbd></button>
  const first=list[0]?.pair
  const discoveries=round?findings(round):[]
  const picture=(s:Pair["left"])=>pool.sources.get(s.observation)?.work.src
  return <div className="refine">
    <div className="ref-head">
      <button className="quiet" disabled={busy} onClick={round?prev:back}><ArrowLeft/>{round?"校准记录":"我的品味"}</button>
      {round&&<small>{scope(round)}　·　已选 {votes.length} / {limit} 组</small>}
      {q&&round&&<button className="quiet" disabled={busy} onClick={()=>void persist({...round,current:null,revision:round.revision+1,ended:Date.now()})}>提前结束</button>}
    </div>
    {error&&<p role="alert">{error}</p>}
    {!round?<><section className="ref-intro">
      <div><h1>偏好校准<em>Refine</em></h1>
        {first?<><p>每次看两件作品，选你更想留下的那一件。<br/>最多 10 组，随时可以停下，选择会自动保存在本机。</p>
          <p>只有你亲自确认的发现才会进入品味档案。</p>
          <label className="field">这次为哪个项目选图？<input placeholder="可留空，不限项目" maxLength={60} value={project} onChange={e=>setProject(e.target.value)}/></label>
          <button className="primary" disabled={busy} onClick={()=>void persist(begin(project,list,rounds))}>开始校准<ArrowRight/></button></>:
          <p>暂时没有合适的对照。可在收藏里分析同一媒介、配色或题材接近，但造型或光影不同的作品。</p>}
      </div>
      {first&&<div className="ref-sample">{[first.left,first.right].map(s=><img alt="" key={s.work} src={picture(s)}/>)}</div>}
    </section>
    {rounds.length>0&&<section className="ref-log"><h2>校准记录</h2>
      {rounds.map(r=><button key={r.id} onClick={()=>select(r.id)}>
        <span>{scope(r)}　<small>{new Date(r.started).toLocaleString("zh-CN")}</small></span>
        <span>{active(r).length} 组　{r.ended?"查看结果":"继续校准"} →</span></button>)}
    </section>}</>:q?<div className="ref-question">
      <progress value={votes.length} max={limit}/>
      <h2>你更喜欢哪一张？</h2>
      {available?<div className="ref-pair">{(["left","right"] as const).map(side=>
        <button key={side} aria-label={answers[side]} disabled={busy} onClick={()=>act(side)}>
          <img key={q[side].observation} src={picture(q[side])} alt=""/>
          <span><kbd>{shortcuts[side]}</kbd> {answers[side]}</span>
        </button>)}</div>:<p>有作品已移出，无法继续这一题。可以提前结束本轮。</p>}
      <div className="ref-controls">
        {(["both","neither","skip"] as const).map(c=>
          <button className="outline-btn" key={c} aria-label={answers[c]} disabled={busy||!available} onClick={()=>act(c)}>{answers[c]} <kbd>{shortcuts[c]}</kbd></button>)}
        {rewind}
      </div>
      <small>都喜欢或都不喜欢只记录整组感受。跳过不计偏好。</small>
    </div>:<section className="ref-results">
      <div className="title-row"><h1>这一轮的发现</h1>{rewind}</div>
      <p>明确二选一 {votes.filter(v=>v.choice==="left"||v.choice==="right").length} 组　·　都喜欢 {votes.filter(v=>v.choice==="both").length} 组　·　都不喜欢 {votes.filter(v=>v.choice==="neither").length} 组　·　跳过 {votes.filter(v=>v.choice==="skip").length} 组</p>
      {!discoveries.length&&<p className="ref-none">暂时没有稳定的取舍。样本不足或选择不一致时，保留记录就好。</p>}
      {discoveries.map(f=>{
        const decision=round.decisions.find(d=>d.key===f.key)
        const status=decision?.state
        const decide=(state?:"confirmed"|"ignored"|"later",custom?:string)=>{
          const decisions=round.decisions.filter(d=>d.key!==f.key)
          if(state)decisions.push({key:f.key,state,at:Date.now(),note:custom})
          void persist({...round,revision:round.revision+1,decisions})
        }
        return <article key={f.key}>
          <small className="accent">比较证据　 /　 {status==="confirmed"?"本人已确认":status==="ignored"?"已忽略":status==="later"?"继续观察":"待确认"}　·　{scope(round)}</small>
          <h2>{decision?.note||f.title}</h2>
          {decision?.note&&<small>仅作说明，未计入方向。原候选为「{f.title}」。</small>}
          <p>支持 {f.support.length} 组　 /　反例 {f.against.length} 组。图片也可能在其他方面不同，请核对你的理由。</p>
          <div className="ref-strip">{[...f.support,...f.against].map(v=>
            <figure key={v.at}><div>{([v.left,v.right]).map((s,i)=>picture(s)?
              <img key={s.work} src={picture(s)} alt={i?"右图":"左图"} className={v.choice===(i?"right":"left")?"chosen":""}/>:<small key={i}>已移出</small>)}</div>
              <figcaption>{f.support.includes(v)?"支持":"反例"} · 选了{answers[v.choice]}</figcaption></figure>)}</div>
          <div className="actions">{status?<button className="outline-btn" disabled={busy} onClick={()=>decide()}>{status==="confirmed"?"撤销确认":status==="later"?"重新判断":"取消忽略"}</button>:<>
            <button className="primary" disabled={busy} onClick={()=>decide("confirmed")}><Check/>确认这项取舍</button>
            <button className="quiet" disabled={busy} onClick={()=>{setEdit(f.key);setNote(f.title)}}>修改说法</button>
            <button className="quiet" disabled={busy} onClick={()=>decide("later")}>继续观察</button>
            <button className="quiet" disabled={busy} onClick={()=>decide("ignored")}>忽略</button></>}</div>
          {edit===f.key&&<Modal title="修改说法" close={()=>setEdit("")}>
            <h2>修改说法</h2>
            <label className="field">我的说明<textarea className="folio-input" maxLength={240} value={note} onChange={e=>setNote(e.target.value)}/></label>
            <small>{medium(f.support[0])} · {scope(round)}。自定义说明不会自动换算为喜欢或回避。</small>
            {error&&<p role="alert">{error}</p>}
            <button className="primary" disabled={busy||!note.trim()} onClick={()=>decide("confirmed",note.trim())}>确认说明</button>
          </Modal>}
        </article>
      })}
      {round.decisions.some(d=>d.state==="confirmed")&&<small>已保存至我的品味。要撤销本轮选择，请先撤销本轮确认。</small>}
      <details><summary>逐组回看比较依据</summary>
        {votes.map((v,i)=><div key={i} className="ref-row"><strong>{i+1}　{medium(v)} · {names[v.axis]}　/　{answers[v.choice]}</strong>
          {[v.left,v.right].map((s,j)=>{
            const source=pool.sources.get(s.observation)
            return <div key={s.work}>{picture(s)&&<img alt="" src={picture(s)}/>}<span>{j?"右":"左"} · {describe([v.medium,v.axis,s.tag].join("/")).label}
              <p>{source?.fields[v.axis].evidence??"作品已移出"}</p></span></div>
          })}</div>)}
      </details>
      <div className="actions"><button className="outline-btn" onClick={prev}>返回校准记录</button><button className="quiet" onClick={back}>我的品味</button></div>
    </section>}
  </div>
}
