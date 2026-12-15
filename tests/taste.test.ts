import {test} from "node:test"
import assert from "node:assert/strict"
import {readFileSync} from "node:fs"
import {discover,effective,wording,type Source,type Judgment} from "../src/taste.ts"
import {type Nine} from "../src/observations.ts"

const pattern:Nine=JSON.parse(readFileSync("tests/fixtures/m31.json","utf8"))
const works=Array.from({length:10},(_,i)=>({id:i+1,name:"画面 "+i,hash:"hash-"+i,colors:[]}))
function samples(){
  return works.map(({id,hash},i)=>{
    const fields=structuredClone(pattern)
    fields.shape.tags=[["organic","angular","round"][i%3]]
    fields.composition.tags=[["offset","focus","center","space"][i%4]]
    fields.color.tags=i<6?["warm","contrast"]:i<8?["cool"]:["neutral"]
    fields.texture={status:"seen" as const,tags:[i<6?"paper":"grain"],area:"画面底色",evidence:"固定响应中的表面细节。"}
    fields.medium.tags=[i<8?"poster":"web"]
    return {workId:id,id,hash,model:"test",schema:4,sampler:1,fields,review:null}
  })
}
const paper="poster/texture/paper",warm="poster/color/warm"
test("情绪只解读，高频只作线索，自由编辑和旧记录不默认正向",()=>{
  const rows=samples()
  rows.forEach((r,i)=>{
    r.fields.mood.status="seen"
    r.fields.mood.tags=[i<6?"quiet":"dynamic"]
    r.fields.color.tags=[i<7?"warm":"cool"]
  })
  const {cards,frequent}=discover(works,rows)
  assert(![...cards,...frequent].some(c=>c.topic.includes("mood")))
  assert(!cards.some(c=>c.topic===warm))
  assert.equal(frequent.find(c=>c.topic===warm)?.basis.support.length,7)
  const value:Judgment={state:"confirmed",basis:cards[0].basis,text:wording(paper,"prefer"),project:"海风"}
  assert.equal(effective(paper,value,"海风"),"note")
  value.direction="prefer"
  assert.equal(effective(paper,value,"海风"),"prefer")
  assert.equal(effective(paper,value,"其他"),"note")
  value.text="不要纸纹"
  assert.equal(effective(paper,value,"海风"),"note")
  value.direction="avoid"
  value.text=wording(paper,"avoid")
  assert.equal(effective(paper,value,"海风"),"avoid")
  value.state="rejected"
  assert.equal(effective(paper,value,"海风"),"note")
})
test("同作品只用最新兼容观察，过滤失败、错图和旧版，历史证据仍可追溯",()=>{
  const rows=samples()
  const repeat=rows.map(r=>({...r,id:r.id+10,model:"替代模型"}))
  const records:Source[]=[...repeat,...rows,{...rows[0],id:111,fields:null},
    {...rows[0],id:222,schema:3},{...rows[0],id:333,hash:"changed"}]
  const found=discover(works,records)
  assert.equal(found.valid,10)
  assert.equal(found.sources.size,20)
  assert.deepEqual(found.cards.find(c=>c.topic===paper)?.basis,
    {total:10,valid:10,applicable:8,support:[11,12,13,14,15,16],conflicts:[]})
  assert.deepEqual(found.cards.find(c=>c.topic===warm)?.basis.conflicts,[17,18])
  assert(!found.cards.some(c=>c.topic.startsWith("web/")))
  repeat[0].fields.color.tags=["cool"]
  assert.equal(discover(works,records).cards.find(c=>c.topic===warm)?.basis.support.length,5)
})
test("同质、同版式、单一样本、均势及无区分力时不强行推断",()=>{
  const rows=samples()
  assert.equal(discover(works,[]).cards.length,0)
  assert.equal(discover(works,rows.slice(0,4)).cards.length,0)
  assert.equal(discover(works,rows.map(r=>({...r,fields:pattern}))).cards.length,0)
  for(const r of rows)r.fields.color.tags=[r.id<=4?"warm":"cool"]
  assert(!discover(works,rows).cards.some(c=>c.topic===warm))
  for(const r of rows)r.fields.texture.tags=["paper"]
  assert(!discover(works,rows).cards.some(c=>c.topic===paper))
  for(const r of rows){
    r.fields.typography={...r.fields.texture,tags:["serif","stack"]}
    r.fields.composition.tags=["center"]
  }
  assert.equal(discover(works,rows).cards.length,0)
})
test("不确定、不适用、纠正和异媒介排除，未出现和明确相反分别计数",()=>{
  const rows:Source[]=samples()
  ;(rows[0].fields as Nine).color.status="unsure"
  ;(rows[1].fields as Nine).color={status:"na",tags:[],area:"主体",evidence:"没有色彩信息。"}
  rows[2].review={support:"有依据",verdict:"纠正",note:"标签有误"}
  const result=discover(works,rows)
  assert.deepEqual(result.cards.find(c=>c.topic===warm)?.basis,
    {total:10,valid:10,applicable:5,support:[4,5,6],conflicts:[7,8]})
  assert.equal(result.cards.find(c=>c.topic===paper)?.basis.applicable,7)
})
test("DeepSeek 真实观察回放，模板组不产生候选，保留可反查的支持与冲突",()=>{
  const rows=readFileSync("docs/m31-v4.jsonl","utf8").trim().split(/\r?\n/).map((s,i)=>{
    const r=JSON.parse(s)
    return {...r,id:i+1,workId:i+1,fields:r.result?.fields}
  })
  const d=discover(rows,rows)
  assert.equal(d.valid,28)
  assert(d.cards.every(c=>c.topic.startsWith("photo/")))
  assert.deepEqual(d.cards.find(c=>c.topic==="photo/composition/space")?.basis,
    {total:30,valid:28,applicable:9,support:[3,4,5,6,10],conflicts:[2,7,9]})
})
