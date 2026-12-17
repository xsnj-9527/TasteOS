// 构建 M3.4 离线盲答封存单文件 HTML，仅内嵌留出集图片与确定性洗牌参数，绝不包含模型预测。
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { build } from "vite"
import react from "@vitejs/plugin-react"
import tailwindcss from "@tailwindcss/vite"
import { computeHoldoutDigest } from "../src/holdout.ts"

const args = process.argv.slice(2)
function flag(name) {
  const i = args.indexOf(name)
  return i >= 0 && i + 1 < args.length ? args[i + 1] : null
}

const holdoutDir = flag("--dir") ?? "assets/holdout/v1"
const outPath = flag("--out") ?? "src-tauri/target/m34-holdout-answer.html"
const seed = Number(flag("--seed") ?? 20261215)
assert(Number.isInteger(seed), "--seed 必须为整数")

const manifestPath = join(holdoutDir, "manifest.json")
assert(existsSync(manifestPath), `缺少留出集清单：${manifestPath}`)
const manifest = JSON.parse(readFileSync(manifestPath, "utf8"))
assert(Array.isArray(manifest.pairs) && manifest.pairs.length > 0, "留出集 manifest.pairs 不能为空")

const sha256 = (buf) => createHash("sha256").update(buf).digest("hex")
const fileMap = new Map()
for (const pair of manifest.pairs) {
  assert(pair.id && pair.a && pair.b, `留出组无效：${JSON.stringify(pair)}`)
  for (const item of [pair.a, pair.b]) {
    const p = resolve(join(holdoutDir, item.file))
    assert(existsSync(p), `缺少留出图片：${p}`)
    const buf = readFileSync(p)
    assert.equal(sha256(buf), item.sha256, `${item.file} SHA-256 不一致`)
    assert.equal(buf.length, item.bytes, `${item.file} 字节数不一致`)
    fileMap.set(item.sha256, p)
  }
}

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

function encodeImages(paths) {
  const input = JSON.stringify([...new Set(paths)])
  const opts = { input, encoding: "utf8", maxBuffer: 200 * 1024 * 1024 }
  const py = process.env.PYTHON || "python"
  try {
    return JSON.parse(execFileSync(py, ["-X", "utf8", "-c", pyScript], opts))
  } catch {
    return JSON.parse(execFileSync("python3", ["-X", "utf8", "-c", pyScript], opts))
  }
}

const encoded = encodeImages([...fileMap.values()])
const images = {}
let embeddedBytes = 0
for (const [hash, p] of fileMap.entries()) {
  const e = encoded[p]
  embeddedBytes += e.bytes
  images[hash] = `data:image/jpeg;base64,${e.b64}`
}

const holdoutDigest = await computeHoldoutDigest(manifest)
const payload = {
  holdoutDigest,
  seed,
  storageKey: `tasteos:m34:answer:${holdoutDigest.slice(0, 12)}:${seed}`,
  manifest,
  images,
}

const [bundle] = await build({
  configFile: false,
  plugins: [react(), tailwindcss()],
  define: { "process.env.NODE_ENV": JSON.stringify("production") },
  build: {
    write: false,
    lib: {
      entry: "tools/m34-answer.tsx",
      name: "TasteM34Answer",
      formats: ["iife"],
    },
  },
})

const script = bundle.output.find((v) => v.type === "chunk").code.replaceAll(/<\/script/gi, "<\\/script")
const style = bundle.output.find((v) => v.fileName.endsWith(".css")).source
const data = JSON.stringify(payload).replaceAll("<", "\\u003c")

mkdirSync(dirname(outPath), { recursive: true })
writeFileSync(
  outPath,
  `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'">
<title>TasteOS · M3.4 留出盲测答卷</title><style>${style}</style></head><body><div id="root"></div><script id="holdout-data" type="application/json">${data}</script>
<script>${script}</script></body></html>`,
)

console.log(
  `已生成 ${outPath}（${manifest.pairs.length} 组 / 摘要 ${holdoutDigest.slice(0, 12)} / 内嵌缩略图 ${(embeddedBytes / 1024 / 1024).toFixed(2)} MB）`,
)
