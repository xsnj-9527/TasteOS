import {contrasts,describe,discover,effective,type Evidence,type Saved} from "./taste.ts"
import {dimensions,type Feature} from "./observations.ts"

export type Pool=ReturnType<typeof discover>
export const answers={left:"左图",right:"右图",both:"都喜欢",neither:"都不喜欢",skip:"跳过"}
export type Choice=keyof typeof answers
type Side={work:number,observation:number,hash:string,tag:string}
export type Pair={medium:string,axis:Feature,left:Side,right:Side,quality:number}
export type Vote=Pair & {choice:Choice,at:number,undone?:number}
export type Decision={key:string,state:"confirmed"|"ignored"|"later",at:number,note?:string}
export type Round={id:string,revision:number,project:string,started:number,current:Pair|null,
  votes:Vote[],decisions:Decision[],ended?:number}
export type StoreRound=(r:Round)=>Promise<void>
export const limit=10
export const active=(r:Round)=>r.votes.filter(v=>!v.undone)
export const target=(p:Pair)=>[p.medium,p.axis,...[p.left.tag,p.right.tag].sort()].join("/")
export const pairId=(p:Pair)=>[p.left.hash,p.right.hash].sort().join(":")
const topic=(p:Pair,tag:string)=>[p.medium,p.axis,tag].join("/")
const winner=(v:Vote)=>v.choice==="left"||v.choice==="right"?v[v.choice].tag:null
const side=(r:Evidence,tag:string):Side=>({work:r.workId,observation:r.id,hash:r.hash,tag})
const tags=(r:Evidence,k:Feature)=>r.fields[k].status==="seen"?r.fields[k].tags:[]
function overlap(a:string[],b:string[]){
  if(!a.length || !b.length)return 0
  return a.filter(x=>b.includes(x)).length/new Set([...a,...b]).size
}
function palette(a:Evidence,b:Evidence){
  const [xs,ys]=[a,b].map(r=>r.work.colors.slice(0,3))
  if(!xs.length || !ys.length)return overlap(tags(a,"color"),tags(b,"color"))
  const distance=(x:string,y:string)=>Math.hypot(...[1,3,5].map(i=>parseInt(x.slice(i,i+2),16)-parseInt(y.slice(i,i+2),16)))
  const mean=(a:string[],b:string[])=>a.reduce((s,x)=>s+Math.min(...b.map(y=>distance(x,y))),0)/a.length
  const diff=(mean(xs,ys)+mean(ys,xs))/2
  return .35*overlap(tags(a,"color"),tags(b,"color"))+.65*Math.exp(-diff/48)
}
// 观察区域的字对仅用于估计题材接近度，不决定审美标签或胜负。
function subject(r:Evidence){
  const words=new Set<string>()
  for(const k of ["shape","composition","texture"] as const){
    const text=r.fields[k].area
    for(let i=1;i<text.length;i++)words.add(text.slice(i-1,i+1))
  }
  return [...words]
}
const axes=dimensions.filter(k=>k!=="medium"&&k!=="mood")
type Option={pair:Pair,priority:number}
export function options(pool:Pool,saved:Saved[],project:string,rounds:Round[]=[]){
  const result:Option[]=[]
  const answered=new Set(rounds.filter(r=>!r.project||r.project===project)
    .flatMap(r=>r.decisions.filter(d=>d.state==="confirmed"&&!d.note).map(d=>d.key.split("/").slice(0,4).join("/"))))
  const high=new Set(pool.frequent.map(c=>c.topic))
  const settled=new Set(saved.filter(s=>effective(s.topic,s.value,project)!=="note").map(s=>s.topic))
  for(const [medium,group] of pool.groups){
    const unique=new Map<string,Evidence>()
    for(const r of group)if(r.work.src&&!unique.has(r.hash))unique.set(r.hash,r)
    const rows=[...unique.values()]
    const subjects=rows.map(subject)
    // 大库限制每件作品的比较窗口，避免穷举整库的笛卡尔积。
    for(let i=0;i<rows.length;i++)for(let j=i+1;j<Math.min(rows.length,i+81);j++){
      const a=rows[i],b=rows[j]
      for(const axis of axes){
        if(axis==="shape"&&medium==="web")continue
        for(const pair of contrasts[axis]??[]){
          const [x,y]=[a,b].map(r=>tags(r,axis).filter(t=>pair.includes(t)))
          if(x.length!==1||y.length!==1||x[0]===y[0])continue
          const others=axes.filter(k=>k!==axis && (tags(a,k).length||tags(b,k).length))
          if(others.length<2)continue
          const similarity=others.reduce((s,k)=>s+overlap(tags(a,k),tags(b,k)),0)/others.length
          const colors=axis==="color"?similarity:palette(a,b)
          const quality=.68*similarity+.2*colors+.12*overlap(subjects[i],subjects[j])
          if(quality<.34)continue
          const p={medium,axis,left:side(a,x[0]),right:side(b,y[0]),quality:Math.round(quality*10000)/10000}
          const keys=[topic(p,x[0]),topic(p,y[0])]
          const priority=answered.has(target(p))||keys.some(t=>settled.has(t)) ? -.2 : keys.some(t=>high.has(t)) ? .18 : .05
          result.push({pair:p,priority})
        }
      }
    }
  }
  // 对照数量足够时优先做能用不同作品复核的比较。
  const coverage=new Map<string,Map<string,Set<string>>>()
  for(const {pair:p} of result){
    const key=target(p)
    if(!coverage.has(key))coverage.set(key,new Map())
    const map=coverage.get(key)!
    for(const s of [p.left,p.right]){
      if(!map.has(s.tag))map.set(s.tag,new Set())
      map.get(s.tag)!.add(s.hash)
    }
  }
  for(const option of result){
    const counts=[...coverage.get(target(option.pair))!.values()].map(set=>set.size)
    if(Math.min(...counts)>=5)option.priority+=.2
  }
  return result
}

export function next(list:Option[],votes:Vote[],previous:Round[]=[],random=Math.random):Pair|null{
  if(votes.length>=limit)return null
  const used=new Map<string,number>(),asked=new Set(votes.map(pairId))
  const prior=new Set(previous.flatMap(r=>active(r).map(pairId)))
  for(const v of votes)for(const s of [v.left,v.right])used.set(s.hash,(used.get(s.hash)??0)+1)
  let best:Pair|null=null,score=-Infinity
  for(const {pair:p,priority} of list){
    const ids=[p.left.hash,p.right.hash]
    if(asked.has(pairId(p)) || ids.some(id=>(used.get(id)??0)>=2))continue
    const same=votes.filter(v=>target(v)===target(p))
    if(same.some(v=>ids.includes(v.left.hash)||ids.includes(v.right.hash)))continue
    const wins=same.map(winner).filter(Boolean)
    const unresolved=new Set(wins).size>1
    const last=same.at(-1)
    // 一次明确选择后换样本复查。遇到分歧继续找证据，连续跳过则换问题。
    const follow=last&&!winner(last) ? -.52 : wins.length>=8 ? -.75 : unresolved ? .4 : wins.length ? .31 : 0
    const repeat=ids.reduce((s,id)=>s+(used.get(id)??0),0)
    const value=p.quality+priority+follow-.22*repeat-(prior.has(pairId(p)) ? .38 : 0)+random()*.025
    if(value>score){score=value;best=p}
  }
  if(!best)return null
  const sideBias=votes.filter(v=>target(v)===target(best!)).reduce((n,v)=>n+(v.left.tag===best!.left.tag?1:-1),0)
  return sideBias>0 || (sideBias===0&&random()<.5)?{...best,left:best.right,right:best.left}:best
}

export function begin(project:string,list:Option[],previous:Round[]=[]):Round{
  const current=next(list,[],previous)
  return {id:crypto.randomUUID(),project:project.trim(),revision:1,started:Date.now(),current,votes:[],decisions:[]}
}
export function answer(round:Round,choice:Choice,list:Option[],previous:Round[]=[]):Round{
  if(!round.current||round.ended)throw new Error("本轮没有待答题目")
  const votes=[...round.votes,{...round.current,choice,at:Date.now()}]
  const current=next(list,votes.filter(v=>!v.undone),previous.filter(r=>r.id!==round.id))
  return {...round,revision:round.revision+1,votes,current,ended:current?undefined:Date.now()}
}
export function undo(round:Round):Round{
  const last=active(round).at(-1)
  if(!last || round.decisions.some(d=>d.state==="confirmed"))throw new Error("请先撤销本轮确认")
  const {left,right,axis,medium,quality}=last
  return {...round,revision:round.revision+1,ended:undefined,current:{left,right,axis,medium,quality},
    votes:round.votes.map(v=>v===last?{...v,undone:Date.now()}:v),decisions:[]}
}
export type Finding={key:string,title:string,support:Vote[],against:Vote[]}
export function findings(r:Round){
  const out:Finding[]=[]
  const groups=new Map<string,Vote[]>()
  for(const v of active(r)){
    if(!winner(v))continue
    const key=target(v)
    if(!groups.has(key))groups.set(key,[])
    groups.get(key)!.push(v)
  }
  for(const [key,all] of groups){
    const first=all[0]
    for(const t of [first.left.tag,first.right.tag]){
      const support=all.filter(v=>winner(v)===t),against=all.filter(v=>winner(v)!==t)
      if(support.length<5 || (against.length && (support.length<7||against.length>1)))continue
      if(new Set(support.map(v=>v.choice)).size<2 || support.filter(v=>v.quality>=.55).length<4)continue
      const other=t===first.left.tag?first.right.tag:first.left.tag
      const {medium,label}=describe(topic(first,t))
      out.push({key:key+"/"+t,title:medium+"中，相比「"+describe(topic(first,other)).label+"」，我更喜欢「"+label+"」",support,against})
    }
  }
  return out.sort((a,b)=>b.support.length-a.support.length).slice(0,3)
}
