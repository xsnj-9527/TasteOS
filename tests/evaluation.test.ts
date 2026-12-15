import { test } from "node:test"
import assert from "node:assert/strict"
import { compare, statistics, type Entry } from "../src/evaluation.ts"

const base:Entry={id:10,workId:3,hash:"abc",sampler:1,prompt:2,schema:2,provider:"deepseek",
  model:"deepseek-flash",revision:"",created:1,batch:"batch",position:1,ms:300,elapsedMs:300,
  fields:{composition:"对称",medium:"平面设计",texture:"纸纹",light:"平涂",evidence:"图中有颗粒"},
  error:null,review:null,usage:{input:1000,output:100,highCny:0.0028}}

test("对照同图同任务，跳过失败和旧版本，优先跨服务",()=>{
  const local={...base,id:2,provider:"ollama",model:"qwen3.5:9b"}
  for(const patch of [{workId:5},{hash:"def"},{sampler:2},{prompt:1},{schema:1},{fields:null}]){
    assert.deepEqual(compare([base,{...local,...patch}]),[base])
  }
  assert.deepEqual(compare([{...base,fields:null},base,{...base,revision:"other"},local]),[base,local])
  assert.deepEqual(compare([base,{...base,id:1}]),[base])
})
test("排除迁移历史，按版本统计，保留失败和缺失用量的分母",()=>{
  const [a,b]=statistics([{...base,batch:"m2"},base,{...base,position:2,ms:200,review:{support:"有依据",verdict:"纠正",note:"曲线"}},
    {...base,fields:null,error:"超时",usage:null,ms:100,position:3},{...base,revision:"v2",usage:null}])
  assert.deepEqual([a.count,a.valid,a.reviewed,a.support,a.correct,a.confirm,a.metered,a.tokens],[3,2,1,1,1,0,2,2200])
  assert.deepEqual(a.first,[300])
  assert.deepEqual(a.warm,[200,100])
  assert(Math.abs(a.cost!-0.28)<1e-8)
  assert.equal(b.cost,null)
  assert.equal(b.reviewed,0)
})
