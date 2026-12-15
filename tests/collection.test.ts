import { test } from "node:test"
import assert from "node:assert/strict"
import { colorFamily, grouped, matches, type Piece } from "../src/collection.ts"

const first:Piece = {
  id:1,added:0,name:"海边.jpg",path:"fixture",hash:"a",thumb:"1.jpg",
  width:100,height:80,note:"想保留的蓝色",issue:null,visionError:null,
  colors:["#1234C0"],vision:{model:"local",digest:"v1",version:1,
    fields:{medium:"摄影",light:"柔光",composition:"偏置",texture:"颗粒",evidence:"左边有一扇窗"}}
}
const second={...first,id:2,colors:["#3456FF"],vision:null}
const third={...first,id:3,colors:["#EE0033"],visionError:"分析失败"}
test("色相及视觉特征分别分组，保留未分析状态",()=>{
  assert.equal(colorFamily("#F0EDEA"),"黑白灰")
  assert.equal(colorFamily("#000000"),"黑白灰")
  assert.equal(colorFamily("#ff0033"),"红色")
  const sample=[first,second,third]
  assert.deepEqual(grouped(sample,"color").map(([key,list])=>[key,list.length]),[["蓝色",2],["红色",1]])
  assert.deepEqual(grouped(sample,"medium").map(([key,list])=>[key,list.length]),[["摄影",2],["未分析",1]])
})
test("按状态、备注和模型依据组合筛选",()=>{
  assert(matches(first,"done","柔光"))
  assert(matches(first,"done","有一扇窗"))
  assert(matches(second,"local","蓝色"))
  assert(!matches(second,"done","蓝色"))
  assert(matches(third,"failed","摄影"))
  assert(!matches(first,"recent",""))
  assert(matches({...first,added:Date.now()/1000},"recent","海边"))
})
