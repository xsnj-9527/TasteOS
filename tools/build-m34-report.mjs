// 核验 M3.4 答案与预测双向封存摘要并生成离线对比报告 HTML 与指标 JSON。
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { build } from "vite"
import react from "@vitejs/plugin-react"
import tailwindcss from "@tailwindcss/vite"
import { evaluateHoldout } from "../src/holdout.ts"

const args = process.argv.slice(2)
function flag(name) {
  const i = args.indexOf(name)
  return i >= 0 && i + 1 < args.length ? args[i + 1] : null
}

const holdoutDir = flag("--dir") ?? "assets/holdout/v1"
const answersPath = flag("--answers") ?? "src-tauri/target/m34-answers-sealed.json"
const predictionsPath = flag("--predictions") ?? "src-tauri/target/m34-predictions-sealed.json"
const outPath = flag("--out") ?? "src-tauri/target/m34-report.html"
const jsonOut = flag("--json-out")

const manifestPath = join(holdoutDir, "manifest.json")
assert(existsSync(manifestPath), `缺少留出集清单：${manifestPath}`)
assert(existsSync(answersPath), `缺少人类封存答案文件：${answersPath}`)
assert(existsSync(predictionsPath), `缺少模型封存预测文件：${predictionsPath}`)

const manifest = JSON.parse(readFileSync(manifestPath, "utf8"))
const sealedAnswers = JSON.parse(readFileSync(answersPath, "utf8"))
const sealedPredictions = JSON.parse(readFileSync(predictionsPath, "utf8"))

const report = await evaluateHoldout(manifest, sealedAnswers, sealedPredictions)

if (jsonOut) {
  mkdirSync(dirname(jsonOut), { recursive: true })
  writeFileSync(jsonOut, JSON.stringify(report, null, 2))
}

const pathByHash = new Map()
for (const pair of manifest.pairs) {
  for (const item of [pair.a, pair.b]) {
    pathByHash.set(item.sha256, resolve(join(holdoutDir, item.file)))
  }
}

const pyThumb = `
import base64, io, json, sys
from PIL import Image
paths = json.loads(sys.stdin.read())
out = {}
for p in paths:
    with Image.open(p) as im:
        rgb = im.convert("RGB")
        if max(rgb.size) > 480:
            rgb.thumbnail((480, 480), Image.Resampling.LANCZOS)
        buf = io.BytesIO()
        rgb.save(buf, format="JPEG", quality=84)
        out[p] = base64.b64encode(buf.getvalue()).decode("ascii")
sys.stdout.write(json.dumps(out))
`

function encode480(paths) {
  const input = JSON.stringify([...new Set(paths)])
  const opts = { input, encoding: "utf8", maxBuffer: 200 * 1024 * 1024 }
  const py = process.env.PYTHON || "python"
  try {
    return JSON.parse(execFileSync(py, ["-X", "utf8", "-c", pyThumb], opts))
  } catch {
    return JSON.parse(execFileSync("python3", ["-X", "utf8", "-c", pyThumb], opts))
  }
}

const encoded = encode480([...pathByHash.values()])
const images = {}
for (const [h, p] of pathByHash.entries()) {
  images[h] = `data:image/jpeg;base64,${encoded[p]}`
}

const [bundle] = await build({
  configFile: false,
  plugins: [react(), tailwindcss()],
  define: { "process.env.NODE_ENV": JSON.stringify("production") },
  build: {
    write: false,
    lib: {
      entry: "tools/m34-report.tsx",
      name: "TasteM34Report",
      formats: ["iife"],
    },
  },
})

const script = bundle.output.find((v) => v.type === "chunk").code.replaceAll(/<\/script/gi, "<\\/script")
const style = bundle.output.find((v) => v.fileName.endsWith(".css")).source
const data = JSON.stringify({ report, manifest, images }).replaceAll("<", "\\u003c")

mkdirSync(dirname(outPath), { recursive: true })
writeFileSync(
  outPath,
  `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'">
<title>TasteOS · M3.4 留出偏好预测对比报告</title><style>${style}</style></head><body><div id="root"></div><script id="report-data" type="application/json">${data}</script>
<script>${script}</script></body></html>`,
)

console.log(
  `已生成 M3.4 对比报告 ${outPath}（明确二选一 ${report.humanBreakdown.explicit} 组，已检验 ${report.arms.length} 个实验组，封存校验通过）`,
)
