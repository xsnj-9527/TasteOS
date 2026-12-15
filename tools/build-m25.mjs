// 打包历史结果和原始测试图，不读取应用档案，不联系模型。
import { createHash } from "node:crypto"
import { readFileSync, writeFileSync, mkdirSync } from "node:fs"
import assert from "node:assert/strict"
import { basename, join } from "node:path"
import { build } from "vite"
import react from "@vitejs/plugin-react"
import tailwindcss from "@tailwindcss/vite"

const read=name=>readFileSync("docs/m25-"+name+".jsonl","utf8").trim().split(/\r?\n/).map(JSON.parse)
const local=read("local"), cloud=read("deepseek")
assert.equal(local.length,30)
assert.equal(cloud.length,30)
const sha=content=>createHash("sha256").update(content).digest("hex")
const key="tasteos:review:"+sha(JSON.stringify([local,cloud]))
const items=local.map(({sample,hash},i)=>{
  assert.equal(sample,basename(sample))
  assert.equal(hash,cloud[i].hash)
  assert.equal(sample,cloud[i].sample)
  const image=readFileSync(join("tests/fixtures/m25",sample))
  assert.equal(hash,sha(image))
  const mime=sample.endsWith(".png")?"png":"jpeg"
  return {id:i+1,name:sample,thumb:"data:image/"+mime+";base64,"+image.toString("base64")}
})
const rows=[cloud,local].flatMap((list,n)=>list.map((r,i)=>{
  const result=r.result
  return {id:n*30+i+1,workId:i+1,hash:r.hash,sampler:r.sampler??1,prompt:r.prompt??2,schema:r.schema??2,
    provider:n?"ollama":"deepseek",model:result?.model??(n?"qwen3.5:9b":"deepseek-flash"),revision:result?.digest??"",
    batch:n?"本机实测":"云端实测",position:i+1,ms:r.ms,elapsedMs:r.elapsedMs,fields:result?.fields??null,
    error:r.error,usage:r.usage??null,created:r.usage?.created??null,review:null}
}).reverse())
const gallery=process.argv.includes("--m31")
const refine=process.argv.includes("--m33")
const profile=refine||process.argv.includes("--m32")
const payload=profile ? {items,refine,records:(await import("./check-m31.mjs")).runs[0]} :
  gallery ? {items,runs:(await import("./check-m31.mjs")).runs} : {key,items,rows}
const [bundle]=await build({
  configFile:false,plugins:[react(),tailwindcss()],define:{"process.env.NODE_ENV":JSON.stringify("production")},
  build:{write:false,lib:{entry:profile?"tools/m32-view.tsx":gallery?"tools/m31-view.tsx":"tools/m25-view.tsx",name:"TasteReview",formats:["iife"]}}
})
const script=bundle.output.find(v=>v.type==="chunk").code.replaceAll(/<\/script/gi,"<\\/script")
const style=bundle.output.find(v=>v.fileName.endsWith(".css")).source
const data=JSON.stringify(payload).replaceAll("<","\\u003c")
const path=refine?"src-tauri/target/m33-refine.html":profile?"src-tauri/target/m32-taste.html":gallery?"src-tauri/target/m31-gallery.html":"src-tauri/target/m25-review.html"
mkdirSync("src-tauri/target",{recursive:true})
writeFileSync(path,`<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'">
<title>TasteOS · ${refine?"偏好校准":profile?"我的品味":gallery?"九维观察":"样本盲评"}</title><style>${style}
.evaluation,.review-top {margin:auto;width:min(100%,1130px)}
.review-top {padding:22px 34px;display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}
.review-top strong {font: bold 25px Georgia,serif}
.evaluation>.actions{padding:0}
@media(max-width:630px){.review-top {padding:16px}}
</style></head><body><div id="root"></div><script id="samples" type="application/json">${data}</script>
<script>${script}</script></body></html>`)
console.log("已生成",path)
