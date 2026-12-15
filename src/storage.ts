import { invoke, isTauri } from "@tauri-apps/api/core"
import { initialDemo, parseDemo, type Demo } from "./model"

const key = "tasteos:browser-preview:demo:v1"

export async function loadDemo() {
  const raw = isTauri() ? await invoke<string | null>("load_demo") : localStorage.getItem(key)
  if (raw === null) return initialDemo()
  return raw === "null" ? null : parseDemo(raw)
}

export async function saveDemo(data: Demo | null) {
  // 清空时只存空状态标记，区分初次启动和已清空。
  const snapshot = JSON.stringify(data)
  if (isTauri()) return invoke<void>("save_demo", { snapshot })
  localStorage.setItem(key, snapshot)
}

export async function exportBrief(markdown: string) {
  if (isTauri()) return invoke<boolean>("export_brief", { markdown })
  const link = document.createElement("a")
  link.href = URL.createObjectURL(new Blob([markdown], { type: "text/markdown;charset=utf-8" }))
  link.download = "DESIGN.md"
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 1000)
  return true
}
