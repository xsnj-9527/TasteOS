import taxonomy from "./taxonomy.json" with { type:"json" }

export type Feature=keyof typeof taxonomy
export const dimensions=Object.keys(taxonomy) as Feature[]
export const legacyDimensions=["composition","medium","light","texture"] as const
type LegacyKey=typeof legacyDimensions[number]
export type Legacy=Record<LegacyKey|"evidence",string> & {uncertain?:LegacyKey[]}
export type Finding={status:"seen"|"unsure"|"na",tags:string[],area:string,evidence:string}
export type Nine=Record<Feature,Finding> & {reference:"image-1",medium:Finding & {materials:string[]},shape:Finding & {inner?:string[]}}
export type Fields=Legacy|Nine
export const names=Object.fromEntries(dimensions.map(k=>[k,taxonomy[k].name])) as Record<Feature,string>
export const states={seen:"已观察",unsure:"不确定",na:"不适用"} as const
export function modern(fields:Fields):fields is Nine {
  return typeof fields.medium==="object" && fields.medium!==null && "color" in fields
}
export function labels(fields:Nine,key:Feature) {
  const tags:Record<string,string>=taxonomy[key].tags
  return fields[key].tags.map(id=>tags[id]).filter(Boolean)
}
export function materials(fields:Nine){
  const tags:Record<string,string>=taxonomy.medium.materials
  return fields.medium.materials.map(id=>tags[id]).filter(Boolean)
}
export function innerShapes(fields:Nine){
  const tags:Record<string,string>=taxonomy.shape.tags
  return (fields.shape.inner??[]).map(id=>tags[id]).filter(Boolean)
}

export function groupNames(fields:Fields|undefined,key:Feature|"materials"|"inner"):string[]{
  if(!fields)return ["未分析"]
  if(!modern(fields)){
    if(!legacyDimensions.some(k=>k===key))return ["未分析"]
    const old=key as LegacyKey
    return [fields.uncertain?.includes(old) || fields[old]==="未知" ? "不确定" : fields[old] || "未分析"]
  }
  const part=key==="materials" ? fields.medium : key==="inner" ? fields.shape : fields[key]
  if(key==="inner" && !fields.shape.inner)return ["未分析"]
  if(part.status!=="seen")return [states[part.status]]
  if(key==="materials")return fields.medium.materials.length ? materials(fields) : ["无内嵌素材"]
  if(key==="inner")return fields.shape.inner?.length ? innerShapes(fields) : ["无次要轮廓"]
  if(key==="medium")return labels(fields,key).map(label=>"载体 · "+label)
  return labels(fields,key)
}

export function observationText(f:Fields){
  if(!modern(f))return [f.evidence,...legacyDimensions.map(key=>f[key])].join(" ")
  return dimensions.flatMap(k=>[names[k],states[f[k].status],...labels(f,k),f[k].area,f[k].evidence,
    ...(k==="medium" ? materials(f).map(label=>"内嵌"+label) : []),
    ...(k==="shape" ? innerShapes(f).map(label=>"次要轮廓"+label) : [])]).join(" ")
}

// 标签来自受控字段。全文搜索只用于找到记录，不能决定分类。
export function caption(f:Fields){
  if(!modern(f))return [f.medium,f.texture].join(" · ")
  const lead:Feature=f.medium.tags.includes("web") ? "composition" : "shape"
  const highlight=(["medium",lead,"color","texture"] as Feature[]).flatMap(key=>
    f[key].status==="seen" ? labels(f,key).slice(0,1) : [])
  return highlight.slice(0,2).join(" · ") || "查看观察"
}
