// 校验原始样本与模型记录。保留首轮关键词规则，命中数不能替代逐张盲评。
import { readFileSync } from "node:fs"
import { createHash } from "node:crypto"
import assert from "node:assert/strict"
import { basename, join } from "node:path"

const rows=readFileSync(process.argv[2] ?? "docs/m25-local.jsonl","utf8").trim().split(/\r?\n/).map(s=>JSON.parse(s))
assert.equal(rows.length,30)
assert.equal(new Set(rows.map(r=>r.hash)).size,30)
for(const r of rows){
  const bytes=readFileSync(join("tests/fixtures/m25",basename(r.sample)))
  assert.equal(createHash("sha256").update(bytes).digest("hex"),r.hash,r.sample)
  assert(r.ms>=0 && r.elapsedMs>=r.ms)
}
const good=rows.filter(r=>r.result && !r.error)
const others=rows.slice(1).map(r=>r.ms)
const seconds=ms=>(ms/1000).toFixed(2)
console.log("有效",good.length,"/",rows.length,"首张秒数",seconds(rows[0].ms),"后续平均秒数",seconds(others.reduce((a,b)=>a+b,0)/others.length),"整批秒数",seconds(rows.at(-1).elapsedMs))
for(const row of rows.filter(r=>r.error)) console.log(row.sample,row.error)
const web=good.filter(r=>r.sample.startsWith("web-"))
const posters=good.filter(r=>r.sample.startsWith("poster-"))
const photos=good.filter(r=>r.sample.startsWith("photo-"))
const anchors={
  astronaut:/国旗.*左.*航天飞机.*右/, brick:/砖块.*交错/,camera:/人物.*左.*右.*草地/,
  chelsea:/猫脸.*(左|中央)/,clock_motion:/中央.*椭圆.*亮斑/,
  coffee:/咖啡杯.*上.*勺.*右下/,grass:/布满.*草叶/,gravel:/布满.*碎石/,
  hubble_deep_field:/密集.*星系/,rocket:/火箭.*居中.*塔架/
}
const odd=r=>Number(r.sample.match(/-(\d+)\.png$/)[1])%2===1
const checks=[
  ["摄影主体或纹理位置",photos,r=>anchors[r.sample.slice(6,-4)].test(r.result.fields.evidence)],
  ["网页图文方向",web,r=>(odd(r) ? /左(侧|文).*右(侧|图)/ : /左(侧|图).*右(侧|文)/).test(r.result.fields.evidence)
    && (odd(r) ? /左(侧.{0,10}(文字|标题|文本)|文)/ : /左(侧.{0,15}(图片|照片|图|摄影)|图)/).test(r.result.fields.evidence)],
  ["海报直边轮廓被明确描述",posters.filter(r=>!odd(r)),r=>/齿轮|直边|直角|矩形/.test(r.result.fields.evidence)],
  ["海报弧线轮廓被明确描述",posters.filter(odd),r=>/花瓣|弧形|曲线|圆弧|扇形|叶片/.test(r.result.fields.evidence)]
]
for(const [name,set,predicate] of checks){
  console.log(name,set.filter(predicate).length,"/",set.length)
}
console.log("有目标线索的有效观察",checks.reduce((n,[,set,predicate])=>n+set.filter(predicate).length,0),"/",good.length)
console.log("网页被标为摄影",web.filter(r=>r.result.fields.medium==="摄影").length,"/",web.length)
console.log("推理步骤合计（毫秒）",rows.reduce((sum,r)=>sum+r.ms,0))
if(rows.some(r=>r.result?.provider==="deepseek")){
  const usage=rows.flatMap(r=>r.usage?[r.usage]:[])
  const total=k=>usage.reduce((sum,r)=>sum+r[k],0)
  console.log("有用量记录",usage.length,"/",rows.length,"输入",total("input"),"命中",total("hits"),"输出",total("output"))
  const high=((total("input")-total("hits"))*2+total("hits")*0.04+total("output")*8)/1e6
  assert(Math.abs(total("highCny")-high)<1e-8)
  console.log("高峰估算",high.toFixed(6),"元，空闲估算",(high/2).toFixed(6),"元")
  const baseline=readFileSync("docs/m25-local.jsonl","utf8").trim().split(/\r?\n/).map(s=>JSON.parse(s))
  const pairs=rows.map((r,i)=>{
    const b=baseline[i]
    assert.equal(r.hash,b.hash)
    assert.equal(r.sample,b.sample)
    assert.deepEqual([r.sampler,r.prompt,r.schema],[1,2,2])
    return [r.result?.fields,b.result?.fields]
  }).filter(([a,b])=>a&&b)
  for(const k of ["composition","medium","light","texture"]){
    console.log(k,"两者相同",pairs.filter(([a,b])=>a[k]===b[k]).length,"/",pairs.length)
  }
}
