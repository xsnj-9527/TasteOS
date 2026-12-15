import type { Fields } from "./observations.ts"

export type Review={support:string,verdict:string,note:string}
export type Entry={
  id:number, workId:number, hash:string, sampler:number, prompt:number, schema:number,
  provider:string, model:string, revision:string, created:number|null,
  batch:string, position:number, ms:number|null, elapsedMs:number|null,
  fields:Fields|null, error:string|null, review:Review|null,
  usage:{input:number|null,output:number|null,highCny:number}|null
}

// 历史记录按新到旧排列，优先选同一任务的跨服务对照。
export function compare(rows:Entry[]){
  const valid=rows.filter(r=>r.fields)
  const first=valid[0]
  if(!first)return []
  const others=valid.filter(r=>r.workId===first.workId && r.hash===first.hash &&
    r.sampler===first.sampler && r.prompt===first.prompt && r.schema===first.schema &&
    (r.provider!==first.provider || r.model!==first.model || r.revision!==first.revision))
  const second=others.find(r=>r.provider!==first.provider) ?? others[0]
  return second ? [first,second] : [first]
}

export function statistics(rows:Entry[]){
  const groups=new Map<string,Entry[]>()
  for(const r of rows){
    if(r.batch==="m2")continue
    const key=JSON.stringify([r.provider,r.model,r.revision,r.sampler,r.prompt,r.schema])
    if(!groups.has(key))groups.set(key,[])
    groups.get(key)!.push(r)
  }
  return Array.from(groups,([key,group])=>{
    const valid=group.filter(r=>r.fields)
    const reviews=valid.flatMap(r=>r.review ? [r.review] : [])
    const usage=group.flatMap(r=>r.usage ? [r.usage] : [])
    const local=group[0].provider==="ollama"
    const times=(first:boolean)=>group.flatMap(r=>r.ms!==null && (r.position===1)===first ? [r.ms] : [])
    return {key,source:group[0],count:group.length,valid:valid.length,reviewed:reviews.length,
      support:reviews.filter(r=>r.support==="有依据").length,
      confirm:reviews.filter(r=>r.verdict==="确认").length,correct:reviews.filter(r=>r.verdict==="纠正").length,
      first:times(true),warm:times(false),metered:usage.length,
      cost:local ? 0 : usage.length ? usage.reduce((n,u)=>n+u.highCny,0)*100/usage.length : null,
      tokens:usage.every(u=>u.input!==null && u.output!==null) && usage.length ?
        usage.reduce((n,u)=>n+u.input!+u.output!,0) : null}
  })
}
