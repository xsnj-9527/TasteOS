import {groupNames,observationText,type Fields,type Feature} from "./observations.ts"
export type Group="all"|"colorRelation"|"materials"|"inner"|Feature
export type Piece = {
  id:number
  added:number
  name:string
  path:string
  hash:string | null
  thumb:string | null
  issue:string | null
  width:number
  height:number
  colors:string[]
  note:string
  vision: {provider?:string, model:string, digest:string, version:number, fields:Fields} | null
  visionError:string | null
}

export function colorFamily(hex?:string) {
  if (!hex) return "未取色"
  const [r,g,b] = [1,3,5].map(i=>parseInt(hex.slice(i,i+2),16))
  const max=Math.max(r,g,b), diff=max-Math.min(r,g,b)
  if (diff<22 || max<40) return "黑白灰"
  const hue=((max===r ? (g-b)/diff : max===g ? 2+(b-r)/diff : 4+(r-g)/diff)*60+360)%360
  if (hue<18 || hue>=345) return "红色"
  if (hue<45) return "橙棕色"
  if (hue<75) return "黄色"
  if (hue<165) return "绿色"
  if (hue<195) return "青色"
  if (hue<255) return "蓝色"
  return "紫粉色"
}

function categories(work:Piece,group:Group){
  if(group==="all")return ["全部作品"]
  if(group==="color")return [colorFamily(work.colors[0])]
  return groupNames(work.vision?.fields,group==="colorRelation"?"color":group)
}

export function matches(work:Piece, filter:string, search:string) {
  const words=[work.name,work.note,colorFamily(work.colors[0]),search.trim() && work.vision ? observationText(work.vision.fields) : ""]
  if(!words.join(" ").toLowerCase().includes(search.trim().toLowerCase())) return false
  switch(filter) {
    case "recent": return Date.now()/1000-work.added<7*86400
    case "failed": return !!(work.issue || work.visionError)
    case "done": return !!work.vision
    case "local": return !!work.thumb && !work.vision
    default: return true
  }
}

export function grouped(works:Piece[], group:Group) {
  const groups = new Map<string,Piece[]>()
  for(const item of works) for(const value of new Set(categories(item,group))) {
    if(!groups.has(value)) groups.set(value,[])
    groups.get(value)!.push(item)
  }
  return Array.from(groups.entries()).sort((a,b)=>b[1].length-a[1].length)
}
export function uniqueWorks(groups:[string,Piece[]][]){
  const works=new Map<number,Piece>()
  for(const [,list] of groups)for(const work of list)works.set(work.id,work)
  return [...works.values()]
}
