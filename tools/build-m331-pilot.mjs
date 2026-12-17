import { createHash } from "node:crypto"
import { execFileSync } from "node:child_process"
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import assert from "node:assert/strict"
import { build } from "vite"
import react from "@vitejs/plugin-react"
import tailwindcss from "@tailwindcss/vite"

const v1Mode = process.argv.includes("--v1")
const sourceDir = v1Mode ? "assets/calibration/v1" : "assets/calibration/pilot"
const manifestPath = join(sourceDir, "manifest.json")
assert(existsSync(manifestPath), `缺少清单文件：${manifestPath}`)

const manifest = JSON.parse(readFileSync(manifestPath, "utf8"))
const sha256 = (buf) => createHash("sha256").update(buf).digest("hex")

const mimeByExt = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
}

function imageSize(buf) {
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) }
  }
  if (buf[0] === 0xff && buf[1] === 0xd8) {
    let i = 2
    while (i + 9 < buf.length) {
      if (buf[i] !== 0xff) break
      const marker = buf[i + 1]
      const len = buf.readUInt16BE(i + 2)
      if ((marker >= 0xc0 && marker <= 0xc3) || (marker >= 0xc5 && marker <= 0xc7)) {
        return { height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7) }
      }
      i += 2 + len
    }
  }
  throw new Error("不支持的图片格式")
}

// 验证磁盘原图并按模式决定原图直嵌（pilot）或 1024px 高清编码内嵌（v1 96 图）。
let totalBytes = 0
let embeddedBytes = 0
const rawItems = []
for (const group of manifest.groups) {
  const expected = group.status === "ready" ? 2 : 1
  assert.equal(group.items.length, expected, `${group.id}（${group.status}）图片数量不符`)
  for (const item of group.items) {
    const filePath = join(sourceDir, item.file)
    assert(existsSync(filePath), `缺少图片文件：${filePath}`)
    const buf = readFileSync(filePath)
    assert.equal(sha256(buf), item.sha256, `${item.file} SHA-256 与清单不一致`)
    assert.equal(buf.length, item.bytes, `${item.file} 字节数与清单不一致`)
    const dim = imageSize(buf)
    assert.equal(dim.width, item.width, `${item.file} 宽度不一致`)
    assert.equal(dim.height, item.height, `${item.file} 高度不一致`)
    const ext = item.file.slice(item.file.lastIndexOf(".")).toLowerCase()
    const mime = mimeByExt[ext]
    assert(mime, `不支持的扩展名：${item.file}`)
    totalBytes += buf.length
    rawItems.push({ filePath, buf, mime })
  }
}

let encodedMap = new Map()
if (v1Mode) {
  const pyScript = `
import base64, io, json, sys
from PIL import Image
paths = json.loads(sys.stdin.read())
out = {}
for p in paths:
    with Image.open(p) as im:
        rgb = im.convert("RGB")
        if max(rgb.size) > 1024:
            rgb.thumbnail((1024, 1024), Image.Resampling.LANCZOS)
        buf = io.BytesIO()
        rgb.save(buf, format="JPEG", quality=86)
        raw = buf.getvalue()
        out[p] = {"b64": base64.b64encode(raw).decode("ascii"), "bytes": len(raw)}
sys.stdout.write(json.dumps(out))
`
  const encoded = JSON.parse(
    execFileSync("python", ["-X", "utf8", "-c", pyScript], {
      input: JSON.stringify(rawItems.map((x) => x.filePath)),
      encoding: "utf8",
      maxBuffer: 200 * 1024 * 1024,
    }),
  )
  for (const { filePath } of rawItems) {
    encodedMap.set(filePath, encoded[filePath])
  }
}

const groups = manifest.groups.map((group) => ({
  ...group,
  items: group.items.map((item) => {
    const filePath = join(sourceDir, item.file)
    if (v1Mode) {
      const e = encodedMap.get(filePath)
      embeddedBytes += e.bytes
      return { ...item, dataUri: `data:image/jpeg;base64,${e.b64}` }
    }
    const found = rawItems.find((x) => x.filePath === filePath)
    embeddedBytes += found.buf.length
    return { ...item, dataUri: `data:${found.mime};base64,${found.buf.toString("base64")}` }
  }),
}))

const payload = {
  version: manifest.version,
  generatedAt: new Date().toISOString(),
  storageKey: `tasteos:m331:${v1Mode ? "v1" : "pilot"}:${sha256(JSON.stringify(manifest.version)).slice(0, 12)}`,
  groups,
}

const [bundle] = await build({
  configFile: false,
  plugins: [react(), tailwindcss()],
  define: { "process.env.NODE_ENV": JSON.stringify("production") },
  build: {
    write: false,
    lib: {
      entry: "tools/m331-pilot.tsx",
      name: "TastePilotGallery",
      formats: ["iife"],
    },
  },
})

const script = bundle.output.find((v) => v.type === "chunk").code.replaceAll(/<\/script/gi, "<\\/script")
const style = bundle.output.find((v) => v.fileName.endsWith(".css")).source
const data = JSON.stringify(payload).replaceAll("<", "\\u003c")

mkdirSync("src-tauri/target", { recursive: true })
const outPath = v1Mode
  ? "src-tauri/target/m331-v1-gallery.html"
  : "src-tauri/target/m331-pilot-gallery.html"
const titleText = v1Mode
  ? "TasteOS · M3.3.1 高质量校准图库（48 组 / 96 张）"
  : "TasteOS · M3.3.1 首批精品对照预览画廊"
writeFileSync(
  outPath,
  `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'">
<title>${titleText}</title><style>${style}
.review-top {margin:auto;width:min(100%,1200px);padding:22px 0;display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}
.review-top strong {font:bold 25px Georgia,serif}
@media(max-width:980px){.review-top{width:92%}}
</style></head><body><div id="root"></div><script id="pilot-data" type="application/json">${data}</script>
<script>${script}</script></body></html>`,
)
const imageTotal = groups.reduce((n, g) => n + g.items.length, 0)
console.log(
  `已生成 ${outPath}（${groups.length} 组 / 已嵌入 ${imageTotal} 张作品，原图合计 ${(totalBytes / 1024 / 1024).toFixed(2)} MB，内嵌合计 ${(embeddedBytes / 1024 / 1024).toFixed(2)} MB）`,
)
