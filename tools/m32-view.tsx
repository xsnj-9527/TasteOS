// 复用正式版候选与交互，只替换样本和保存位置。
import {createRoot} from "react-dom/client"
import {Portfolio} from "../src/Profile"
import palette from "../tests/fixtures/m33-colors.json"
import type {Round,StoreRound} from "../src/refine"
import type {Saved,Source,Change} from "../src/taste"
import "../src/style.css"
import "../src/personal.css"

type Item={id:number,name:string,thumb:string}
type RecordRow={hash:string,result:null|Pick<Source,"fields"|"model">}
const {items,records,refine}:{refine:boolean,items:Item[],records:RecordRow[]}=JSON.parse(document.getElementById("samples")!.textContent!)
const colors:Record<string,string[]>=palette
const works=items.map(({id,name,thumb},i)=>({id,name,src:thumb,colors:colors[records[i].hash],hash:records[i].hash}))
const history=records.map(({hash,result},i)=>({id:i+1,workId:i+1,hash,model:result?.model??"",
  fields:result?.fields??null,review:null,sampler:1,schema:4})).reverse()
const key=refine?"tasteos:m33:offline:v4:1":"tasteos:m32:offline:v4:1"
const readRounds=():Round[]=>JSON.parse(localStorage.getItem(key+":rounds")??"[]")
const store:StoreRound=async r=>{
  const previous=readRounds()
  if((previous.find(v=>v.id===r.id)?.revision??0)+1!==r.revision)throw new Error("记录已变化，请刷新页面。")
  localStorage.setItem(key+":rounds",JSON.stringify([r,...previous.filter(v=>v.id!==r.id)]))
}
function read():Saved[]{
  try{return JSON.parse(localStorage.getItem(key)??"[]")}catch{return []}
}
function latest(rows:Saved[]){
  return [...new Map(rows.map(r=>[r.topic,r])).values()].sort((a,b)=>b.id-a.id)
}
const save:Change=async(topic,previous,value)=>{
  const rows=read()
  if((latest(rows).find(r=>r.topic===topic)?.id??null)!==previous)throw new Error("记录有变动，请刷新页面。")
  if(value)rows.push({topic,value,id:(rows.at(-1)?.id??0)+1,saved:Math.floor(Date.now()/1000)})
  else rows.splice(rows.findIndex(r=>r.id===previous),1)
  try{localStorage.setItem(key,JSON.stringify(rows))}catch{throw new Error("请允许本地存储后再保存。")}
  return latest(rows)
}
createRoot(document.getElementById("root")!).render(<>
  <header><div className="review-top"><strong>TasteOS</strong>
    <small>离线体验　/　30 张测试图 · deepseek-flash　/　判断只保存在此浏览器，和个人档案隔离</small>
  </div></header>
  <main className="personal"><Portfolio works={works} history={history} startRefine={refine} corpus={refine?"engineering":undefined} sessions={refine?readRounds():[]} store={refine?store:undefined} initial={latest(read())} save={save}/></main>
</>)
