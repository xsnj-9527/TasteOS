import { createRoot } from "react-dom/client"
import { useState } from "react"
import { ReviewPanel } from "../src/BlindReview"
import type { Entry, Review } from "../src/evaluation"
import "../src/style.css"
import "../src/personal.css"

const {key,items,rows}:{key:string,items:{id:number,name:string,thumb:string}[],rows:Entry[]}=
  JSON.parse(document.getElementById("samples")!.textContent!)
function load():Record<number,Review>{
  try{return JSON.parse(localStorage.getItem(key)??"{}")}catch{return {}}
}
function App(){
  const [saved,setSaved]=useState(load)
  const [initial]=useState(()=>rows.map(row=>({...row,review:saved[row.id]??null})))
  async function persist(id:number,review:Review){
    const next={...load(),[id]:review}
    try{localStorage.setItem(key,JSON.stringify(next))}
    catch{throw new Error("请允许浏览器使用本地存储后再保存。")}
    setSaved(next)
  }
  function download(){
    const ratings=rows.filter(r=>saved[r.id]).map(r=>({sample:items[r.workId-1].name,hash:r.hash,
      model:r.model,revision:r.revision,review:saved[r.id]}))
    const a=document.createElement("a")
    a.href=URL.createObjectURL(new Blob([JSON.stringify(ratings,null,2)],{type:"application/json"}))
    a.download="TasteOS-M25-评分.json"
    a.click()
    setTimeout(()=>URL.revokeObjectURL(a.href),1000)
  }
  return <>
    <header><div className="review-top">
      <strong>TasteOS</strong>
      <small>30 张测试图　·　离线评测　·　评分仅保存在当前浏览器</small>
      <button className="outline-btn" disabled={!Object.keys(saved).length} onClick={download}>导出评分</button>
    </div></header>
    <ReviewPanel items={items} initial={initial} image={item=>item.thumb} persist={persist}/>
  </>
}
createRoot(document.getElementById("root")!).render(<App/>)
