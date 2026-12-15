import { useEffect, useRef, useState } from "react"
import { invoke } from "@tauri-apps/api/core"
import { Cloud, Monitor, ShieldCheck } from "lucide-react"
import { Modal } from "./Modal"
import { thumb } from "./Detail"
import type { Piece } from "./collection"
import { preferredProvider, type Provider } from "./provider"

export type Choice={provider:Provider, local:string, account:string}
export type Config={provider:Provider,model:string,account:string}
type Plan={
  prompt:string, fen:number, maxImages:number, output:number, alias:string,
  capabilities:Record<Provider,{address:string,image:boolean|"detect",multiple:boolean,structured:boolean}>
}
export function initialChoice():Choice{
  return {provider:preferredProvider(localStorage.getItem("tasteos:provider"),false,false),local:localStorage.getItem("tasteos:local-model") ?? "qwen3.5:9b",
    account:localStorage.getItem("tasteos:account") ?? "default"}
}
export function remember(value:Choice){
  localStorage.setItem("tasteos:provider",value.provider)
  localStorage.setItem("tasteos:local-model",value.local)
  localStorage.setItem("tasteos:account",value.account)
}

type Props={
  initial:Choice, close:()=>void, save:(choice:Choice)=>void
  batch?:{items:Piece[],confirm:(config:Config,budget:number)=>void}
}

export function Models({initial,close,save,batch}:Props){
  const [choice,setChoice]=useState(initial)
  const [plan,setPlan]=useState<Plan>()
  const [problem,setProblem]=useState("")
  const [status,setStatus]=useState("")
  const [configured,setConfigured]=useState<boolean>()
  const [busy,setBusy]=useState(false)
  const [approved,setApproved]=useState(false)
  const [deleting,setDeleting]=useState(false)
  const [settings,setSettings]=useState(!batch)
  const password=useRef<HTMLInputElement>(null)
  const {provider,local,account}=choice
  const cloud=provider==="deepseek"
  const accountValid=/^[a-zA-Z0-9._-]{1,40}$/.test(account)
  const localValid=/^[\w.:/-]{1,100}$/.test(local.trim()) && !/cloud/i.test(local)
  const ready=cloud ? accountValid && configured : localValid
  const items=batch?.items ?? []
  const budget=cloud && plan ? plan.fen*items.length : 0
  const config={provider,model:cloud ? plan?.alias ?? "" : local.trim(),account}

  useEffect(()=>{
    let active=true
    async function load(){
      const data=await invoke<Plan>("analysis_plan")
      const previous=localStorage.getItem("tasteos:local-model")!==null || localStorage.getItem("tasteos:account")!==null
      const saved=localStorage.getItem("tasteos:provider")
      if(!saved && !previous){
        const account=localStorage.getItem("tasteos:configured-account") ?? initial.account
        const key=await invoke<boolean>("key_status",{account}).catch(()=>false)
        if(active)setChoice({...initial,account,provider:preferredProvider(saved,previous,key)})
      }
      if(active)setPlan(data)
    }
    void load().catch(e=>{if(active)setProblem(String(e))})
    return ()=>{active=false}
  },[initial])
  useEffect(()=>{
    if(!cloud || !accountValid)return
    let current=true
    invoke<boolean>("key_status",{account}).then(value=>{if(current)setConfigured(value)})
      .catch(e=>{if(current)setProblem(String(e))})
    return ()=>{current=false}
  },[cloud,account,accountValid])
  function edit(patch:Partial<Choice>){
    if(patch.account!==undefined || patch.provider!==undefined){
      setConfigured(undefined)
      if(password.current)password.current.value=""
    }
    setChoice({...choice,...patch})
    setProblem("");setStatus("");setApproved(false);setDeleting(false)
  }
  async function act(action:()=>Promise<string>){
    setBusy(true);setProblem("");setStatus("");setDeleting(false)
    try{setStatus(await action())}catch(e){setProblem(String(e))}finally{setBusy(false)}
  }
  function update(remove:boolean){
    void act(async()=>{
      const request=invoke("update_key",{account,key:remove ? null : password.current!.value})
      password.current!.value=""
      await request
      if(!remove)localStorage.setItem("tasteos:configured-account",account.toLowerCase())
      else if(localStorage.getItem("tasteos:configured-account")===account.toLowerCase())localStorage.removeItem("tasteos:configured-account")
      setConfigured(!remove)
      return remove ? "已删除此账号的密钥" : "密钥已保存到 Windows 凭据管理器"
    })
  }
  function submit(){
    const value={provider,local:localValid ? local.trim() : initial.local,account:accountValid ? account.toLowerCase() : initial.account}
    if(settings && batch){setSettings(false);setStatus("");setProblem("");return}
    save(value)
    if(batch)batch.confirm(config,budget)
    else close()
  }
  const title=settings ? "模型设置" : "视觉分析"
  return <Modal large title={title} close={close}>
    <div className="models stack">
      <h2>{title}</h2>
      {plan && <fieldset disabled={busy} className="stack">
        <div className="actions">
          <button className="outline-btn" aria-pressed={!cloud} disabled={!cloud} onClick={()=>edit({provider:"ollama"})}><Monitor/>本机 Ollama</button>
          <button className="outline-btn" aria-pressed={cloud} disabled={cloud} onClick={()=>edit({provider:"deepseek"})}><Cloud/>DeepSeek 官方</button>
        </div>
        <small>{plan.capabilities[provider].address}　·　{cloud ? plan.alias+"　·　图片 / 多图 / JSON" : "按模型检测视觉能力　·　单图 / JSON"}</small>
        {cloud ? <>
          {settings ? <>
            <label className="field">账号标签<input value={account} maxLength={40} onChange={e=>edit({account:e.target.value})}/></label>
            <small>{accountValid ? configured===undefined ? "正在查询本机凭据…" : configured ? "已配置专用密钥" : "尚未配置密钥" : "使用英文、数字、点、下划线或连字符，标签不区分大小写。"}</small>
            <label className="field">专用 API Key<input ref={password} type="password" maxLength={512} autoComplete="off" spellCheck={false} placeholder="仅在新增或替换时输入"/></label>
            <small>密钥保存在此 Windows 账号的凭据管理器。保存后仍需逐批授权才能发送图片。</small>
            <div className="actions">
              <button className="outline-btn" disabled={!accountValid || configured===undefined} onClick={()=>update(false)}>{configured ? "替换密钥" : "保存密钥"}</button>
              {configured && (deleting ? <>
                <button className="quiet accent" onClick={()=>update(true)}>确认删除此密钥</button>
                <button className="quiet" onClick={()=>setDeleting(false)}>取消</button>
              </> : <button className="quiet" onClick={()=>setDeleting(true)}>删除密钥</button>)}
            </div>
          </> : <div className="actions">
            <span>账号 {account} · {configured ? "已配置" : "未就绪"}</span>
            <button className="quiet" onClick={()=>{setSettings(true);setApproved(false)}}>模型设置</button>
          </div>}
        </> : <>
          <label className="field">本机模型名称<input value={local} maxLength={100} onChange={e=>edit({local:e.target.value})}/></label>
          <small>请启动 Ollama 或运行 npm run vision，按 ollama list 填写完整模型名称。可复用相同版本的观察。</small>
          {!localValid && <small className="accent">请填写有效的本地模型名称。</small>}
        </>}
        {settings ? <>
          <div className="actions">
            <button className="outline-btn" disabled={!ready} onClick={()=>act(()=>invoke<string>("test_model",{config}))}>测试连接</button>
            <small>仅查询模型能力，不发送作品。</small>
          </div>
          <small>应用会记住你选择的服务。每批图片需单独确认，失败时不会自动切换。</small>
          {status && <p role="status">{status}</p>}
        </> : <>
          <p>将逐张向{cloud ? " DeepSeek 官方" : "本机 Ollama"}发送以下 {items.length} 张 JPEG 缩略图，最长边 768 像素。文件名仅供核对，原图、路径、文件名和备注均不发送。</p>
          <div className="scope">{items.map(w=><div key={w.id}>
            <img src={thumb(w)} alt=""/><span title={w.name}>{w.name}</span>
          </div>)}</div>
          <details><summary>查看随图发送的完整提示词与九维词表</summary><p>{plan.prompt}</p></details>
          {cloud ? items.length>plan.maxImages ? <p className="accent">云端单批最多 {plan.maxImages} 张。请缩小选择范围。</p> : <>
            <small>按高峰价估算，每张最多请求 1 次，输出上限 {plan.output} tokens，不自动重试。实际费用以账单为准。停止后已发请求仍可能计费。</small>
            <label><input type="checkbox" checked={approved} onChange={e=>setApproved(e.target.checked)}/>我有权外发这些图片，同意本批预计预算 ¥{(budget/100).toFixed(2)}</label>
          </> : <small>仅在本机处理，无 API 费用。观察不会写入个人偏好。</small>}
        </>}
        <div className="actions">
          <button className="primary" disabled={!ready || (!settings && cloud && (!approved || items.length>plan.maxImages))} onClick={submit}>
            <ShieldCheck/>{settings ? batch ? "返回本批确认" : "使用此模型" : (cloud ? "授权发送 " : "确认分析 ")+items.length+" 张"}
          </button>
          <button className="quiet" onClick={close}>{settings ? "关闭设置" : "仅保留本地取色"}</button>
        </div>
      </fieldset>}
      {problem && <p role="alert">{problem}</p>}
    </div>
  </Modal>
}
