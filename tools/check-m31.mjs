// 仅核对历史文件与可复现的标签条件。结果的视觉正确性另行看图核实。
import assert from "node:assert/strict"
import {createHash} from "node:crypto"
import {readFileSync} from "node:fs"
import {basename,join} from "node:path"

const hash=b=>createHash("sha256").update(b).digest("hex")
function read(name,expected){
  const bytes=readFileSync("docs/"+name+".jsonl")
  assert.equal(hash(bytes),expected,name+" 历史记录发生变化")
  const rows=bytes.toString().trim().split(/\r?\n/).map(JSON.parse)
  assert.equal(rows.length,30)
  assert.equal(new Set(rows.map(r=>r.hash)).size,30)
  return rows
}
const local=read("m25-local","97237e246c8b06339ec408e224d2df8284cc8f78c7301f9edf02a6e90caecee8")
const baseline=read("m25-deepseek","a5819bd19971e2dc3e451f3f8dbf802002fe3a3ff898555700fe85d3a2b36c31")
const first=read("m31-v3","327218ad4708776a596b7f0889d3e60ce52646f5adf693ac6529309dafb64559")
const current=read("m31-v4","455170e7c8bbb3624b3d45428c7c27b4631b29097402c3680d0b2d8d96ce407f")
for(const [i,{sample,hash:digest}] of local.entries()){
  assert.equal(basename(sample),sample)
  assert.equal(hash(readFileSync(join("tests/fixtures/m25",sample))),digest)
  for(const list of [baseline,first,current]){
    assert.equal(list[i].sample,sample)
    assert.equal(list[i].hash,digest)
  }
}
function summarize(rows,version){
  const good=rows.filter(r=>r.result)
  const measured=rows.filter(r=>r.usage)
  for(const r of rows){
    assert.equal(r.schema,version)
    assert.equal(r.prompt,version)
    assert.equal(r.sampler,1)
    assert.notEqual(!!r.result,!!r.error)
    if(r.result){
      assert.equal(r.result.model,"deepseek-flash")
      assert.equal(r.result.fields.reference,"image-1")
      assert.equal(Object.keys(r.result.fields).length,10)
    }
    if(r.usage)assert(r.usage.output<=1600)
  }
  const sum=key=>measured.reduce((total,r)=>total+r.usage[key],0)
  const count=(prefix,test)=>good.filter(r=>r.sample.startsWith(prefix+"-")&&test(r.result.fields,r.sample)).length
  const seen=(part,id)=>part.status==="seen"&&part.tags.includes(id)
  const poster=count("poster",(f,s)=>seen(f.shape,Number(s[7])%2?"organic":"angular") &&
    f.shape.tags.length===1 && f.shape.inner?.includes("round"))
  const web=count("web",f=>seen(f.medium,"web")&&f.medium.materials.includes("photo"))
  const photo=count("photo",f=>seen(f.medium,"photo")&&f.typography.status==="na")
  console.log("v"+version,{结构有效:good.length,海报外缘和内圆分列:version===3?"旧格式无分层":poster,网页内嵌摄影:web,
    排版不适用:count("photo",f=>f.typography.status==="na"),
    独立摄影且排版不适用:photo,失败:rows.filter(r=>r.error).map(r=>r.sample),毫秒:rows.at(-1).elapsedMs,
    已计量:measured.length,输入:sum("input"),命中:sum("hits"),输出:sum("output"),高峰估算:sum("highCny").toFixed(8)})
  return [good.length,measured.length,poster,web,photo]
}
assert.deepEqual(summarize(first,3),[26,30,0,10,9])
assert.deepEqual(summarize(current,4),[28,29,10,9,9])
export const runs=[current,first,baseline]
