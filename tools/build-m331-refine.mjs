// 打包 M3.3.1 高质量校准图库与 DeepSeek v4 实测观察，生成断网可用的单文件离线校准页。
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { build } from "vite"
import react from "@vitejs/plugin-react"
import tailwindcss from "@tailwindcss/vite"

const sourceDir = "assets/calibration/v1"
const manifestPath = join(sourceDir, "manifest.json")
const colorsPath = join(sourceDir, "colors.json")
const obsPath = "docs/m331-v1-deepseek.jsonl"

assert(existsSync(manifestPath), `缺少清单文件：${manifestPath}`)
assert(existsSync(colorsPath), `缺少色板文件：${colorsPath}`)
assert(existsSync(obsPath), `缺少 DeepSeek 观察文件：${obsPath}`)

const manifest = JSON.parse(readFileSync(manifestPath, "utf8"))
const colorsMap = JSON.parse(readFileSync(colorsPath, "utf8"))
const obsRows = readFileSync(obsPath, "utf8")
  .trim()
  .split(/\r?\n/)
  .map((line) => JSON.parse(line))

assert.equal(manifest.groups.length, 48, "v1 清单应包含 48 组")
const manifestItems = manifest.groups.flatMap((g) => {
  assert.equal(g.status, "ready", `${g.id} 状态应为 ready`)
  assert.equal(g.items.length, 2, `${g.id} 必须为 2 张图`)
  return g.items
})
assert.equal(manifestItems.length, 96, "v1 清单应包含 96 张作品")
assert.equal(obsRows.length, 96, "DeepSeek 观察应包含 96 条记录")

const sha256 = (buf) => createHash("sha256").update(buf).digest("hex")
let rawTotalBytes = 0
const rawItems = manifestItems.map((item, i) => {
  const filePath = join(sourceDir, item.file)
  assert(existsSync(filePath), `缺少图片文件：${filePath}`)
  const buf = readFileSync(filePath)
  assert.equal(sha256(buf), item.sha256, `${item.file} SHA-256 与清单不一致`)
  assert.equal(buf.length, item.bytes, `${item.file} 字节数与清单不一致`)
  const colors = colorsMap[item.sha256]
  assert(Array.isArray(colors) && colors.length > 0, `${item.file} 缺少有效采样式色板`)

  const obs = obsRows[i]
  assert.equal(obs.sample, item.file, `第 ${i + 1} 条观察文件名不匹配：${obs.sample} vs ${item.file}`)
  assert.equal(obs.hash, item.sha256, `第 ${i + 1} 条观察哈希不匹配：${item.file}`)
  assert.notEqual(Boolean(obs.result), Boolean(obs.error), `${item.file} result 与 error 必须二选一`)

  rawTotalBytes += buf.length
  return { id: i + 1, item, filePath, colors, obs }
})

const pyScript = `
import base64, io, json, sys
from PIL import Image
paths = json.loads(sys.stdin.read())
out = {}
for p in paths:
    with Image.open(p) as im:
        rgb = im.convert("RGB")
        if max(rgb.size) > 900:
            rgb.thumbnail((900, 900), Image.Resampling.LANCZOS)
        buf = io.BytesIO()
        rgb.save(buf, format="JPEG", quality=86)
        raw = buf.getvalue()
        out[p] = {"b64": base64.b64encode(raw).decode("ascii"), "bytes": len(raw)}
sys.stdout.write(json.dumps(out))
`

function encodeThumbs(paths) {
  const input = JSON.stringify(paths)
  const opts = { input, encoding: "utf8", maxBuffer: 200 * 1024 * 1024 }
  const py = process.env.PYTHON || "python"
  try {
    return JSON.parse(execFileSync(py, ["-X", "utf8", "-c", pyScript], opts))
  } catch {
    return JSON.parse(execFileSync("python3", ["-X", "utf8", "-c", pyScript], opts))
  }
}

const encoded = encodeThumbs(rawItems.map((x) => x.filePath))
let embeddedBytes = 0
const items = rawItems.map(({ id, item, filePath, colors }) => {
  const e = encoded[filePath]
  embeddedBytes += e.bytes
  return {
    id,
    name: item.file,
    hash: item.sha256,
    thumb: `data:image/jpeg;base64,${e.b64}`,
    colors,
  }
})

const records = rawItems.map(({ obs }) => ({
  hash: obs.hash,
  result: obs.result ? { model: obs.result.model, fields: obs.result.fields } : null,
}))

const validObsCount = records.filter((r) => r.result !== null).length
const payload = {
  version: manifest.version,
  storageKey: "tasteos:m331:curated:v1",
  items,
  records,
}

const [bundle] = await build({
  configFile: false,
  plugins: [react(), tailwindcss()],
  define: { "process.env.NODE_ENV": JSON.stringify("production") },
  build: {
    write: false,
    lib: {
      entry: "tools/m331-refine.tsx",
      name: "TasteCuratedRefine",
      formats: ["iife"],
    },
  },
})

const script = bundle.output.find((v) => v.type === "chunk").code.replaceAll(/<\/script/gi, "<\\/script")
const style = bundle.output.find((v) => v.fileName.endsWith(".css")).source
const data = JSON.stringify(payload).replaceAll("<", "\\u003c")

const outPath = "src-tauri/target/m331-refine.html"
mkdirSync("src-tauri/target", { recursive: true })
writeFileSync(
  outPath,
  `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'">
<title>TasteOS · 高质量审美校准</title><style>${style}
.evaluation,.review-top {margin:auto;width:min(100%,1130px)}
.review-top {padding:22px 34px;display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}
.review-top strong {font:bold 25px Georgia,serif}
.evaluation>.actions{padding:0}
@media(max-width:630px){.review-top {padding:16px}}
</style></head><body><div id="root"></div><script id="samples" type="application/json">${data}</script>
<script>${script}</script></body></html>`,
)

console.log(
  `已生成 ${outPath}（96 张作品，有效观察 ${validObsCount} / ${records.length}，原图合计 ${(rawTotalBytes / 1024 / 1024).toFixed(2)} MB，内嵌缩略图合计 ${(embeddedBytes / 1024 / 1024).toFixed(2)} MB）`,
)
