import { dimensions, modern, type Feature, type Nine } from "./observations.ts"
import type { Entry } from "./evaluation.ts"
import pairs from "./contrasts.json" with {type:"json"}
import taxonomy from "./taxonomy.json" with {type:"json"}

export type Artwork={id:number,hash:string|null,name:string,colors:string[],sampler?:number,src?:string}
export type Basis={total:number,valid:number,applicable:number,support:number[],conflicts:number[]}
export type Judgment={direction?:"prefer"|"avoid"|"note",state:"confirmed"|"later"|"rejected",text:string,project:string,basis:Basis}
export type Saved={id:number,saved:number,topic:string,value:Judgment}
export type Card={topic:string,basis:Basis}
export type Source=Pick<Entry,"id"|"workId"|"model"|"hash"|"sampler"|"schema"|"fields"|"review"> & {archived?:number}
export type Evidence=Source & {fields:Nine,work:Artwork}
export type Change=(topic:string,previous:number|null,value:Judgment|null)=>Promise<Saved[]>
export function describe(topic:string){
  const [carrier,axis,tag]=topic.split("/") as [string,Feature,string]
  const media:Record<string,string>=taxonomy.medium.tags
  const tags:Record<string,string>=taxonomy[axis].tags
  return {axis,medium:media[carrier],label:tags[tag]}
}

// 只对明确的相反标签列出冲突。没有提及、相邻档位、同图共存均不表明反感。
export const contrasts:Partial<Record<Feature,string[][]>>=pairs

export function wording(topic:string,direction:"prefer"|"avoid"){
  const {medium,label}=describe(topic)
  return (direction==="prefer"?"我喜欢":"我回避")+medium+"中的"+label
}
export function effective(topic:string,v:Judgment,project:string):"prefer"|"avoid"|"note"{
  if(v.state!=="confirmed" || topic.split("/")[1]==="mood" || (v.project && v.project!==project))return "note"
  const d=v.direction
  return d && d!=="note" && v.text===wording(topic,d) ? d : "note"
}
const signature=(row:Evidence,axis:Feature)=>{
  const f=row.fields[axis]
  return f.status==="seen"?[...f.tags].sort().join(","):""
}
function repeatedLayout(group:Evidence[]){
  const counts=new Map<string,number>()
  for(const row of group){
    const type=signature(row,"typography"),layout=signature(row,"composition")
    if(!type || !layout)continue
    const key=layout+"|"+type
    const n=(counts.get(key)??0)+1
    if(n>=group.length*.8)return true
    counts.set(key,n)
  }
  return false
}

// 支持作品至少跨两种其他维度发生变化，避免把同套素材的细微改版看成独立发现。
function diverse(rows:Evidence[],axis:Feature){
  const other=dimensions.filter(k=>k!==axis && k!=="medium" && k!=="mood")
  const varying=other.filter(k=>new Set(rows.map(r=>signature(r,k)).filter(Boolean)).size>1)
  if(varying.length<2 || repeatedLayout(rows))return false
  const profiles=new Map<string,number>()
  for(const r of rows){
    const key=varying.map(k=>signature(r,k)).join("|")
    profiles.set(key,(profiles.get(key)??0)+1)
  }
  return profiles.size>=3 && !Array.from(profiles.values()).some(n=>n>=rows.length*.8)
}

export function discover(items:Artwork[],history:Source[]){
  const works=new Map(items.map(w=>[w.id,w]))
  const latest=new Map<number,Evidence>()
  const sources=new Map<number,Evidence>()
  for(const r of history){
    const work=works.get(r.workId)
    if(!work?.hash || r.hash!==work.hash || (!r.archived && work.sampler!==undefined && work.sampler!==r.sampler)
      || r.schema!==4 || !r.fields || !modern(r.fields))continue
    const row={...r,fields:r.fields,work}
    sources.set(r.id,row)
    if(!r.archived && (!latest.has(work.id)||latest.get(work.id)!.id<r.id))latest.set(work.id,row)
  }
  const total=works.size,valid=latest.size
  const groups=new Map<string,Evidence[]>()
  for(const r of latest.values()){
    const m=r.fields.medium
    if(m.status!=="seen" || m.tags[0]==="other" || r.review?.verdict==="纠正" ||
      (r.review && r.review.support!=="有依据"))continue
    const id=m.tags[0]
    if(!groups.has(id))groups.set(id,[])
    groups.get(id)!.push(r)
  }
  const frequent:Card[]=[],cards:Card[]=[],notes:string[]=[]
  for(const [medium,group] of groups){
    const name=(taxonomy.medium.tags as Record<string,string>)[medium]
    if(group.length<5){notes.push(name+"只有 "+group.length+" 件可比较，至少需要 5 件。");continue}
    const uniform=repeatedLayout(group)
    const start=cards.length
    for(const axis of dimensions){
      if(axis==="mood" || axis==="medium" || (axis==="shape" && medium==="web"))continue
      const rows=group.filter(r=>r.fields[axis].status==="seen")
      const applicable=rows.length
      if(applicable<5)continue
      for(const tag of Object.keys(taxonomy[axis].tags)){
        const includes=(r:Evidence)=>r.fields[axis].tags.includes(tag)
        const support=rows.filter(includes)
        const opposite=contrasts[axis]?.find(pair=>pair.includes(tag))??[]
        const conflicts=rows.filter(r=>!includes(r) && r.fields[axis].tags.some(t=>opposite.includes(t)))
        const card={topic:[medium,axis,tag].join("/"),basis:{total,valid,applicable,
          support:support.map(r=>r.id),conflicts:conflicts.map(r=>r.id)}}
        if(support.length>applicable*.85){frequent.push(card);continue}
        if(uniform || support.length<3 || support.length*2<applicable || applicable-support.length<2
          || conflicts.length>=support.length || !diverse(support,axis))continue
        cards.push(card)
      }
    }
    if(cards.length===start)notes.push(name+"的证据过于相似、差异不明显或可比较的作品不足。")
  }
  cards.sort((a,b)=>b.basis.conflicts.length-a.basis.conflicts.length ||
    b.basis.support.length-a.basis.support.length || a.topic.localeCompare(b.topic))
  return {cards,frequent,groups,total,valid,sources,notes}
}
