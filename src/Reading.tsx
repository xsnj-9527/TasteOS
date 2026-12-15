import { useState } from "react"
import { ChevronDown } from "lucide-react"
import { dimensions, innerShapes, labels, legacyDimensions, materials, modern, names, states,
  type Feature, type Fields, type Nine } from "./observations"

function Line({data,axis}:{data:Nine,axis:Feature}){
  const finding=data[axis]
  const tags=labels(data,axis)
  const inner=axis==="medium" ? materials(data) : []
  return <div className="finding" data-axis={axis}>
    <div className="finding-head">
      <span>{axis==="medium"?"作品载体":names[axis]}</span>
      {finding.status!=="seen" && <em>{states[finding.status]}</em>}
      <strong>{tags.join(" · ")}</strong>
    </div>
    {!!inner.length && <div className="embedded">内嵌素材　{inner.join(" · ")}</div>}
    {axis==="shape" && !!data.shape.inner?.length && <div className="embedded">次要轮廓　{innerShapes(data).join(" · ")}</div>}
    <small>{finding.area}</small>
    <p>{finding.evidence}</p>
  </div>
}

function FullReading({data}:{data:Nine}){
  return <>
    <div className="chapter">画面与材质</div>
    {dimensions.slice(0,5).map(k=><Line data={data} axis={k} key={k}/>)}
    <div className="chapter">版面与载体</div>
    {dimensions.slice(5,8).map(k=><Line data={data} axis={k} key={k}/>)}
    <div className="chapter">模型解读 · 一种可能</div>
    <Line data={data} axis="mood"/>
  </>
}

export function Reading({fields,compact=false}:{fields:Fields,compact?:boolean}){
  const [full,setFull]=useState(false)
  if(!modern(fields))return <div className="legacy-reading">
    <p>{fields.evidence}</p>
    <dl>{legacyDimensions.map(k=><div key={k}>
      <dt>{names[k]}</dt><dd>{fields[k]}{fields.uncertain?.includes(k) && "（存疑）"}</dd>
    </div>)}</dl>
    <small>旧版四维观察 · 媒介未区分载体与素材。色彩关系、造型、信息密度、排版与情绪氛围未分析。</small>
  </div>
  const web=fields.medium.tags.includes("web") || fields.medium.tags.includes("interface")
  const priority:Feature[]=web ? ["typography","composition","density"] : ["shape","composition","texture"]
  const key=priority.find(k=>fields[k].status==="seen") ?? "composition"
  const medium=fields.medium.status==="seen" ? labels(fields,"medium").join("、") : states[fields.medium.status]
  const embedded=materials(fields)
  const mood=fields.mood
  return <div className="reading">
    <div className="reading-lead">
      <strong>{medium}</strong>
      {fields.medium.status==="seen" && !!embedded.length && <span>内嵌{embedded.join("、")}</span>}
    </div>
    <p>{fields[key].evidence}</p>
    {!compact && <p>{fields.color.status==="seen" ? fields.color.evidence : fields.medium.evidence}</p>}
    {!compact && mood.status!=="na" && <div className="interpretation">
      <small>模型解读{mood.status==="unsure"?" · 不确定":""}</small>
      <span>{labels(fields,"mood").join("、")}</span>
      <p>{mood.evidence}</p>
    </div>}
    <button className="quiet reveal" aria-expanded={full} onClick={()=>setFull(!full)}>
      {full ? "收起依据" : "查看九维依据"}<ChevronDown/>
    </button>
    {full && <FullReading data={fields}/>}
  </div>
}
