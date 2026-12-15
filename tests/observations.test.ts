import {test} from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import {grouped,matches,uniqueWorks,type Piece} from "../src/collection.ts"
import {dimensions,groupNames,caption,modern,type Fields,type Nine} from "../src/observations.ts"
import {preferredProvider} from "../src/provider.ts"

const fields:Nine=JSON.parse(readFileSync("tests/fixtures/m31.json","utf8"))
function work(id:number,f?:Fields):Piece{
  return {id,added:1,name:"样本",path:"",hash:"a",width:1,height:1,thumb:"1.jpg",colors:["#ff0000"],
    note:"",issue:null,visionError:null,vision:f?{model:"test",digest:"",version:modern(f)?4:2,fields:f}:null}
}
test("多标签分组仅按受控字段，计数、选择与请求范围去重",()=>{
  const sample=work(1,fields)
  const set=grouped([sample,work(2)],"colorRelation")
  assert.deepEqual(set.map(([label])=>label),["暖调","色彩对比","局部强调色","未分析"])
  assert.deepEqual(uniqueWorks(set).map(w=>w.id),[1,2])
  assert.equal(caption(fields),"海报 · 混合轮廓")
  assert.deepEqual(groupNames(fields,"shape"),["混合轮廓"])
  assert.deepEqual(groupNames(fields,"inner"),["圆形几何"])
  assert.equal(dimensions.length,9)
  for(const term of ["右侧主体","混合轮廓","次要轮廓圆形几何","内嵌平面图形","局部强调色"])assert(matches(sample,"done",term))
  const changed=structuredClone(fields)
  changed.shape.evidence="即使出现直边几何或有机曲线字样，也不能据此改组。"
  assert.deepEqual(groupNames(changed,"shape"),["混合轮廓"])
})
test("旧媒介不提升为载体，旧观察、无模型、不确定与不适用分开",()=>{
  const old={medium:"摄影",composition:"居中",texture:"纸纹",light:"平涂",evidence:"图中左边有照片"}
  const web=structuredClone(fields)
  web.medium.tags=["web"]
  web.medium.materials=["photo","vector"]
  assert.deepEqual(groupNames(web,"medium"),["载体 · 网页"])
  assert.deepEqual(groupNames(web,"materials"),["摄影","平面图形"])
  assert.deepEqual(groupNames(old,"medium"),["摄影"])
  for(const key of ["color","shape","density","typography","mood","materials","inner"] as const)
    assert.deepEqual(groupNames(old,key),["未分析"])
  assert.deepEqual(groupNames(fields,"texture"),["不确定"])
  assert.deepEqual(groupNames(fields,"mood"),["不确定"])
  assert.deepEqual(groupNames(fields,"typography"),["不适用"])
  assert.deepEqual(grouped([work(1)],"shape")[0][0],"未分析")
  assert.equal(grouped([work(1)],"color")[0][0],"红色")
})
test("已有选择优先，历史不明保留原服务，新用户仅在有凭据时推荐云端",()=>{
  assert.equal(preferredProvider("ollama",true,true),"ollama")
  assert.equal(preferredProvider("deepseek",true,false),"deepseek")
  assert.equal(preferredProvider(null,true,true),"ollama")
  assert.equal(preferredProvider(null,false,false),"ollama")
  assert.equal(preferredProvider(null,false,true),"deepseek")
})
