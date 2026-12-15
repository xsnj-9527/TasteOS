import { createRoot } from "react-dom/client"
import { useState } from "react"
import { Reading } from "../src/Reading"
import type { Fields } from "../src/observations"
import "../src/style.css"
import "../src/personal.css"
import "./m31-view.css"

type Row={hash:string, result:{fields:Fields}|null, error:string|null}
const {items,runs}:{items:{name:string,thumb:string}[],runs:Row[][]}=
  JSON.parse(document.getElementById("samples")!.textContent!)
const versions=["M3.1 修订版","M3.1 首轮","M2.5 四维"]
const checks=(name:string)=>name.startsWith("poster-")?["主轮廓","次要轮廓"]:
  name.startsWith("web-")?["网页与内嵌素材","版块边界"]:["作品载体","排版适用性"]
const key="tasteos:m31:verification:v4"
type Notes=Record<string,Record<string,string>>
function load():Notes{
  try{return JSON.parse(localStorage.getItem(key)??"{}")}catch{return {}}
}
function App(){
  const [i,select]=useState(()=>items.findIndex(item=>item.name==="poster-6.png"))
  const [v,version]=useState(0)
  const [notes,setNotes]=useState(load)
  const [temporary,warn]=useState(false)
  const {name,thumb}=items[i]
  const {result,error,hash}=runs[v][i]
  const entry=notes[hash]??{}
  function record(field:string,value:string){
    const next={...notes,[hash]:{...entry,[field]:value}}
    setNotes(next)
    try{localStorage.setItem(key,JSON.stringify(next));warn(false)}catch{warn(true)}
  }
  function download(){
    const output=items.map(({name},j)=>{
      const {hash,error}=runs[0][j]
      return {sample:name,hash,schema:4,error,checks:checks(name),review:notes[hash]??{}}
    })
    const link=document.createElement("a")
    link.href=URL.createObjectURL(new Blob([JSON.stringify(output,null,2)],{type:"application/json"}))
    link.download="TasteOS-M31-看图核实.json"
    link.click()
    setTimeout(()=>URL.revokeObjectURL(link.href),1000)
  }
  return <>
    <header><div className="review-top"><strong>TasteOS</strong>
      <small>九维观察　/　deepseek-flash　·　离线回放</small>
      <button className="outline-btn" onClick={download}>导出修订版核实记录</button>
    </div></header>
    <main className="proofs">
      <div className="proof-controls">
        <button className="quiet" onClick={()=>select((i+items.length-1)%items.length)}>← 上一张</button>
        <select aria-label="测试作品" value={i} onChange={e=>select(Number(e.target.value))}>
          {items.map(({name},j)=><option key={name} value={j}>{j+1} / {items.length}　{name}</option>)}
        </select>
        <button className="quiet" onClick={()=>select((i+1)%items.length)}>下一张 →</button>
      </div>
      <div className="proof-layout">
        <figure><img src={thumb} alt={name}/></figure>
        <section>
          <div className="versions">{versions.map((label,j)=><button key={j} aria-pressed={v===j} onClick={()=>version(j)}>{label}</button>)}</div>
          {result ? <Reading key={name+v} fields={result.fields}/> : <p role="alert">本次未生成有效观察。{error}</p>}
          {v===0 && result && <fieldset>
            <legend>对照原图核实</legend>
            {checks(name).map(field=><label key={field}>{field}
              <select value={entry[field]??""} onChange={e=>record(field,e.target.value)}>
                <option value="">待核实</option>
                {["相符","有误","无法判断"].map(t=><option key={t}>{t}</option>)}
              </select>
            </label>)}
            <textarea aria-label="核实备注" placeholder="记录位置或反例" value={entry.note??""} onChange={e=>record("note",e.target.value)}/>
            <small>{temporary?"当前浏览器无法保存，请在关闭前导出。":"仅保存在当前浏览器，不写入个人档案。"}</small>
          </fieldset>}
        </section>
      </div>
    </main>
  </>
}
createRoot(document.getElementById("root")!).render(<App/>)
