export type Provider="ollama"|"deepseek"

// M2.5 只持久化标签与模型名。无法判断当时是否主动选过本机时沿用原默认。
export function preferredProvider(saved:string|null,previousSettings:boolean,configured:boolean):Provider{
  if(saved==="ollama" || saved==="deepseek")return saved
  return configured && !previousSettings ? "deepseek" : "ollama"
}
