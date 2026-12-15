import {test} from "node:test"
import assert from "node:assert/strict"
import {readFileSync} from "node:fs"
import palette from "./fixtures/m33-colors.json" with {type:"json"}
import {discover,type Artwork,type Source} from "../src/taste.ts"
import {active,answer,begin,coverage,findings,isEngineeringRound,next,options,pairId,relativeOrderings,target,undo,type Pair,type Vote,type Choice} from "../src/refine.ts"
const fixture=JSON.parse(readFileSync("tests/fixtures/m31.json","utf8"))
function synthetic(n=20){
  const works:Artwork[]=[],rows:Source[]=[]
  for(let i=0;i<n;i++){
    const fields=structuredClone(fixture)
    fields.shape.tags=[i%2?"organic":"angular"]
    fields.shape.area="植物"+Math.floor(i/2)
    fields.color.tags=[i%4<2?"warm":"cool"]
    const id=i+1,hash="image"+id
    works.push({id,name:hash,src:hash,hash,colors:[]})
    rows.push({id,workId:id,hash,schema:4,sampler:1,model:"模拟",review:null,fields})
  }
  return {works,rows}
}
const {works,rows}=synthetic()
const list=options(discover(works,rows),[],"")
const real=readFileSync("docs/m31-v4.jsonl","utf8").trim().split(/\r?\n/).map((s,i)=>{
  const r=JSON.parse(s)
  return {...r,id:i+1,workId:i+1,src:"fixture",colors:(palette as Record<string,string[]>)[r.hash],fields:r.result?.fields}
})
const replay=options(discover(real,real),[],"")
const pick=(p:Pair,tag:string):Choice=>p.left.tag===tag?"left":"right"
test("冷暖对照与造型对照都存在，跳过会改变下一题，反向摆放不改变偏好",()=>{
  const first=next(list,[],[],()=>0)!
  const asVote=(choice:Choice):Vote=>({...first,choice,at:1})
  assert.notEqual(target(next(list,[asVote("skip")],[],()=>0)!),target(next(list,[asVote("left")],[],()=>0)!))
  const q=next(list,[],[],()=>.999)!
  assert.equal(q.left.work,first.right.work)
  assert.equal(q.right.work,first.left.work)
})
test("真实回放每题同媒介、同图对不重用，同一作品最多两次，恢复曲线目标",()=>{
  let r=begin("测试",replay)
  const used=new Set<string>(),counts=new Map<string,number>()
  while(r.current){
    const p=r.current
    assert.equal(used.has(pairId(p)),false)
    used.add(pairId(p))
    assert.notEqual(p.axis,"mood")
    for(const side of [p.left,p.right]){
      assert.equal(real[side.work-1].fields.medium.tags[0],p.medium)
      counts.set(side.hash,(counts.get(side.hash)??0)+1)
    }
    if(p.medium==="poster"&&p.axis==="shape")assert.equal(Math.floor((p.left.work-1)/2),Math.floor((p.right.work-1)/2))
    r=answer(r,p.axis==="shape"?pick(p,"organic"):"skip",replay)
  }
  assert(Math.max(...counts.values())<=2)
  assert.equal(findings(r)[0].key,"poster/shape/angular/organic/organic")
  assert.equal(active(r).length,10)
  assert.equal(r.decisions.length,0)
})
test("跳过、双选、双拒绝和矛盾不产生方向，结束后可撤销重算",()=>{
  for(const choice of ["skip","both","neither","alternating"] as const){
    let r=begin("",list)
    while(r.current)r=answer(r,choice==="alternating"?pick(r.current,active(r).length%2?"angular":"organic"):choice,list)
    assert.deepEqual(findings(r),[])
  }
  const only=list.filter(o=>o.pair.axis==="shape")
  let r=begin("仅此项目",only)
  for(let i=0;i<5;i++)r=answer(r,pick(r.current!,"organic"),only)
  assert.equal(findings(r).length,1)
  const last=r.votes.at(-1)!
  r=undo(JSON.parse(JSON.stringify(r)))
  assert.equal(active(r).length,4)
  assert.equal(r.current?.left.work,last.left.work)
  assert.equal(findings(r).length,0)
  assert(r.votes.at(-1)?.undone)
  r=answer(r,pick(r.current!,"angular"),only)
  for(let i=0;i<3;i++)r=answer(r,pick(r.current!,"organic"),only)
  assert.equal(findings(r)[0].against.length,1)
})
test("重复哈希、不足素材、跨媒介、情绪均不配对",()=>{
  const {works,rows}=synthetic(2)
  const run=()=>options(discover(works,rows),[],"")
  assert.equal(run().length,1)
  assert.equal(answer(begin("",run()),"left",run()).current,null)
  works[1].hash=rows[1].hash=rows[0].hash
  assert.equal(run().length,0)
  works[1].hash=rows[1].hash="b"
  const f=rows[1].fields as typeof fixture
  f.medium.tags=["web"]
  assert.equal(run().length,0)
  f.medium.tags=["poster"];f.shape.tags=["angular"];f.mood.tags=["dynamic"]
  assert.equal(run().length,0)
})
test("选题质量模拟，随机与固定策略分开计数，固定种子可复现",()=>{
  let seed=20261215
  const random=()=>((seed=(Math.imul(1664525,seed)+1013904223)>>>0)/4294967296)
  const only=list.filter(o=>o.pair.axis==="shape")
  const compare=(policy:string,n:number,choices:typeof list)=>{
    let hits=0,off=0
    for(let i=0;i<n;i++){
      const votes:Vote[]=[]
      for(let j=0;j<10;j++){
        const p=next(choices,votes,[],random)
        if(!p)break
        if(choices===replay&&p.medium==="poster"&&p.axis==="shape")
          assert.equal(Math.floor((p.left.work-1)/2),Math.floor((p.right.work-1)/2))
        const choice=policy==="random"?random()<.5?"left":"right":
          policy==="contradict"?pick(p,j%2?"angular":"organic"):
          p.axis==="shape" && [p.left.tag,p.right.tag].includes(policy)?pick(p,policy):"skip"
        votes.push({...p,choice,at:j})
      }
      const results=findings({id:"mock",started:0,project:"",revision:1,current:null,votes,decisions:[]})
      if(results.some(f=>f.key.endsWith("/"+policy)))hits++
      if(results.some(f=>!f.key.endsWith("/"+policy)))off++
    }
    return {n,hits,off}
  }
  const stable=compare("organic",100,only),reverse=compare("angular",100,only)
  const randomRuns=compare("random",1000,only),contradict=compare("contradict",100,only)
  const naturalRandom=compare("random",1000,replay)
  const recovered=compare("organic",100,replay)
  const mixed=compare("organic",100,list)
  console.log({stable,reverse,randomRuns,contradict,naturalRandom,recovered,mixed})
  assert.equal(stable.hits+reverse.hits,200)
  assert.equal(contradict.off,0)
  assert.equal(recovered.hits,100)
  assert.equal(mixed.hits,100)
  assert(randomRuns.off<50 && naturalRandom.off<100)
})
test("仅相对更好不转为绝对发现，都不喜欢不归因单一特征，工程样本历史严格隔离",()=>{
  const only=list.filter(o=>o.pair.axis==="shape")
  let rel=begin("相对测试",only,[],"curated")
  while(rel.current){
    const c:Choice=rel.current.left.tag==="organic"?"left_only":"right_only"
    rel=answer(rel,c,only)
  }
  assert.deepEqual(findings(rel),[])
  const summaries=relativeOrderings(rel)
  assert.equal(summaries.length,1)
  assert.equal(summaries[0].votes.length,active(rel).length)

  // 撤销可逆：撤回最后一个 left_only 后恢复原题并少一条相对排序。
  const rewound=undo(rel)
  assert.equal(relativeOrderings(rewound)[0].votes.length,active(rel).length-1)

  // 混合：5 次 neither + 5 次明确二选一也不把 neither 计入反例。
  let mix=begin("混合",only,[],"curated")
  for(let i=0;i<5;i++)mix=answer(mix,"neither",only)
  for(let i=0;i<5;i++)mix=answer(mix,pick(mix.current!,"organic"),only)
  assert.equal(findings(mix).length,1)
  assert.equal(findings(mix)[0].against.length,0)

  // 工程样本历史隔离：无 corpus 但含工程哈希，或 corpus==="engineering" 均判定为工程记录。
  const engVote:Vote={...replay[0].pair,choice:"left",at:1}
  assert.equal(isEngineeringRound({id:"legacy",revision:1,project:"",started:1,current:null,votes:[engVote],decisions:[{key:"k",state:"confirmed",at:2}]}),true)
  assert.equal(isEngineeringRound(begin("",only,[],"engineering")),true)
  assert.equal(isEngineeringRound(begin("",only,[],"personal")),false)
  assert.equal(isEngineeringRound(begin("",only,[],"curated")),false)

  // coverage 二分图匹配与 10 题双维发现验证：两维各 6 组独立图对时，10 题可双双达标。
  const cov=coverage(list)
  assert.equal(cov.totalTargets,2)
  assert.equal(cov.reachableTargets,2)
  let multi=begin("双维",list,[],"curated")
  while(multi.current){
    const p=multi.current
    const want=p.axis==="shape"?"organic":"warm"
    multi=answer(multi,pick(p,want),list)
  }
  const found=findings(multi)
  assert.equal(found.length,2)
  assert(found.some(f=>f.key.includes("shape") && f.key.endsWith("/organic")))
  assert(found.some(f=>f.key.includes("color") && f.key.endsWith("/warm")))
})
