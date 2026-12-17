// 审计 M3.4 留出集是否与工程测试库、高质量校准库、用户档案快照及内部存在精确或近似图像泄漏。
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import { existsSync, readdirSync, readFileSync } from "node:fs"
import { join, resolve } from "node:path"
import engineeringHashes from "../src/engineering-hashes.json" with { type: "json" }
import { checkLeakage, computeHoldoutDigest } from "../src/holdout.ts"

const args = process.argv.slice(2)
function flag(name) {
  const i = args.indexOf(name)
  return i >= 0 && i + 1 < args.length ? args[i + 1] : null
}

const holdoutDir = flag("--dir") ?? "assets/holdout/v1"
const profilePath = flag("--profile")
const maxHamming = Number(flag("--max-hamming") ?? 8)
const jsonOutput = args.includes("--json")

const manifestPath = join(holdoutDir, "manifest.json")
if (!existsSync(manifestPath)) {
  console.error(`尚未建立留出集清单：${manifestPath}`)
  process.exit(1)
}

const manifest = JSON.parse(readFileSync(manifestPath, "utf8"))
assert(Array.isArray(manifest.pairs) && manifest.pairs.length > 0, "留出集 manifest.pairs 不能为空")

const sha256 = (buf) => createHash("sha256").update(buf).digest("hex")
const holdoutFiles = []
for (const pair of manifest.pairs) {
  assert(pair.id && pair.a && pair.b, `留出组结构无效：${JSON.stringify(pair)}`)
  for (const item of [pair.a, pair.b]) {
    const filePath = resolve(join(holdoutDir, item.file))
    assert(existsSync(filePath), `缺少留出图片：${filePath}`)
    const buf = readFileSync(filePath)
    assert.equal(sha256(buf), item.sha256, `${item.file} SHA-256 与清单不一致`)
    assert.equal(buf.length, item.bytes, `${item.file} 字节数与清单不一致`)
    holdoutFiles.push({ key: item.sha256, path: filePath })
  }
}

const forbiddenExact = []
const engList = readdirSync("tests/fixtures/m25")
  .filter((n) => /\.(png|jpe?g|webp|bmp|gif)$/i.test(n))
  .sort()
const engHashes = new Set(engineeringHashes)
for (const name of engList) {
  const p = resolve(join("tests/fixtures/m25", name))
  const h = sha256(readFileSync(p))
  forbiddenExact.push({ pool: "engineering", sample: name, sha256: h })
  engHashes.delete(h)
}
for (const h of engHashes) {
  forbiddenExact.push({ pool: "engineering", sample: h.slice(0, 12), sha256: h })
}

const calSamples = []
for (const dir of ["assets/calibration/pilot", "assets/calibration/v1"]) {
  const mp = join(dir, "manifest.json")
  if (!existsSync(mp)) continue
  const m = JSON.parse(readFileSync(mp, "utf8"))
  for (const g of m.groups ?? []) {
    for (const item of g.items ?? []) {
      const p = resolve(join(dir, item.file))
      forbiddenExact.push({ pool: `calibration:${dir}`, sample: item.file, sha256: item.sha256 })
      if (existsSync(p)) calSamples.push({ pool: `calibration:${dir}`, sample: item.file, path: p })
    }
  }
}

if (profilePath) {
  assert(existsSync(profilePath), `档案快照不存在：${profilePath}`)
  const snap = JSON.parse(readFileSync(profilePath, "utf8"))
  for (const w of snap.works ?? []) {
    if (w.hash) forbiddenExact.push({ pool: "profile-snapshot", sample: w.name, sha256: w.hash })
  }
}

const allPaths = [
  ...holdoutFiles.map((x) => x.path),
  ...engList.map((n) => resolve(join("tests/fixtures/m25", n))),
  ...calSamples.map((x) => x.path),
]

const pyScript = `
import json, sys
from PIL import Image

def dhash64(path):
    with Image.open(path) as im:
        gray = im.convert("L").resize((9, 8), Image.Resampling.LANCZOS)
        fn = getattr(gray, "get_flattened_data", gray.getdata)
        px = list(fn())
    bits = 0
    for row in range(8):
        off = row * 9
        for col in range(8):
            bits = (bits << 1) | (1 if px[off + col] > px[off + col + 1] else 0)
    return f"{bits:016x}"

paths = json.loads(sys.stdin.read())
out = {p: dhash64(p) for p in paths}
sys.stdout.write(json.dumps(out))
`

function computeDHashes(paths) {
  const input = JSON.stringify([...new Set(paths)])
  const opts = { input, encoding: "utf8", maxBuffer: 50 * 1024 * 1024 }
  const py = process.env.PYTHON || "python"
  try {
    return JSON.parse(execFileSync(py, ["-X", "utf8", "-c", pyScript], opts))
  } catch {
    return JSON.parse(execFileSync("python3", ["-X", "utf8", "-c", pyScript], opts))
  }
}

const dhashes = computeDHashes(allPaths)
const holdoutDHashes = {}
for (const { key, path } of holdoutFiles) holdoutDHashes[key] = dhashes[path]

const forbiddenDHashes = [
  ...engList.map((name) => ({
    pool: "engineering",
    sample: name,
    dhash: dhashes[resolve(join("tests/fixtures/m25", name))],
  })),
  ...calSamples.map((s) => ({
    pool: s.pool,
    sample: s.sample,
    dhash: dhashes[s.path],
  })),
]

const report = checkLeakage({
  manifest,
  forbiddenExact,
  forbiddenDHashes,
  holdoutDHashes,
  maxHamming,
})
const holdoutDigest = await computeHoldoutDigest(manifest)

if (jsonOutput) {
  console.log(JSON.stringify({ holdoutDigest, ...report }, null, 2))
} else {
  console.log(
    `M3.4 留出集防泄漏审计：${manifest.pairs.length} 组 / ${report.checkedItems} 张，摘要 ${holdoutDigest.slice(0, 12)}，状态=${report.ok ? "通过（零泄漏）" : "发现违规"}`,
  )
  if (!report.ok) {
    console.error(JSON.stringify(report, null, 2))
  }
}

if (!report.ok) process.exit(1)
