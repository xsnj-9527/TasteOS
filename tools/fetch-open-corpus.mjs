import { createHash } from "node:crypto"
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs"
import https from "node:https"
import { extname, isAbsolute, join, resolve, sep } from "node:path"
import { setTimeout as wait } from "node:timers/promises"
import { pathToFileURL } from "node:url"

const DEFAULT_OUT = resolve(process.cwd(), "..", "TasteOS_Materials", "staging")
const USER_AGENT = "TasteOS/0.1 (local aesthetic library builder)"

const CATEGORY_DIRS = {
  poster: "01_poster",
  web: "02_web",
  packaging: "03_packaging",
  photo: "04_photo",
}

const IMAGE_EXTS = new Set([".jpg", ".jpeg", ".png", ".webp", ".gif", ".bmp"])

export function assertSafeOutputDir(outDir, repoRoot = process.cwd()) {
  const target = resolve(outDir)
  const repo = resolve(repoRoot)
  const targetNorm = target.toLowerCase()
  const repoNorm = repo.toLowerCase()
  if (targetNorm === repoNorm || targetNorm.startsWith(repoNorm + sep.toLowerCase())) {
    throw new Error(`为严守四库隔离，拒绝将外部参考素材写入 TasteOS 仓库内部目录：${target}`)
  }
  return target
}

export function parseImageDimensions(buf) {
  if (!buf || buf.length < 16) return null
  // PNG
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47 && buf.length >= 24) {
    return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20), ext: "png" }
  }
  // GIF
  if ((buf.subarray(0, 6).toString("ascii") === "GIF87a" || buf.subarray(0, 6).toString("ascii") === "GIF89a") && buf.length >= 10) {
    return { width: buf.readUInt16LE(6), height: buf.readUInt16LE(8), ext: "gif" }
  }
  // BMP
  if (buf[0] === 0x42 && buf[1] === 0x4d && buf.length >= 26) {
    return { width: Math.abs(buf.readInt32LE(18)), height: Math.abs(buf.readInt32LE(22)), ext: "bmp" }
  }
  // WebP
  if (buf.subarray(0, 4).toString("ascii") === "RIFF" && buf.subarray(8, 12).toString("ascii") === "WEBP") {
    const chunk = buf.subarray(12, 16).toString("ascii")
    if (chunk === "VP8X" && buf.length >= 30) {
      const width = 1 + (buf[24] | (buf[25] << 8) | (buf[26] << 16))
      const height = 1 + (buf[27] | (buf[28] << 8) | (buf[29] << 16))
      return { width, height, ext: "webp" }
    }
    if (chunk === "VP8 " && buf.length >= 30) {
      const width = buf.readUInt16LE(26) & 0x3fff
      const height = buf.readUInt16LE(28) & 0x3fff
      return { width, height, ext: "webp" }
    }
    if (chunk === "VP8L" && buf.length >= 25) {
      const bits = buf.readUInt32LE(21)
      const width = (bits & 0x3fff) + 1
      const height = ((bits >> 14) & 0x3fff) + 1
      return { width, height, ext: "webp" }
    }
  }
  // JPEG
  if (buf[0] === 0xff && buf[1] === 0xd8) {
    let i = 2
    while (i + 9 < buf.length) {
      if (buf[i] !== 0xff) {
        i++
        continue
      }
      const marker = buf[i + 1]
      if (marker === 0xd8 || marker === 0xd9 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
        i += 2
        continue
      }
      if (i + 4 > buf.length) break
      const len = buf.readUInt16BE(i + 2)
      if (len < 2 || i + 2 + len > buf.length) break
      const isSof =
        (marker >= 0xc0 && marker <= 0xc3) ||
        (marker >= 0xc5 && marker <= 0xc7) ||
        (marker >= 0xc9 && marker <= 0xcb) ||
        (marker >= 0xcd && marker <= 0xcf)
      if (isSof && i + 9 <= buf.length) {
        return { width: buf.readUInt16BE(i + 7), height: buf.readUInt16BE(i + 5), ext: "jpg" }
      }
      i += 2 + len
    }
  }
  return null
}

export function filterCandidates(
  candidates,
  { minEdge = 800, maxPerCreator = 3, existingIds = new Set(), existingUrls = new Set(), limit = 12 } = {},
) {
  const chosen = []
  const seenIds = new Set(existingIds)
  const seenUrls = new Set(existingUrls)
  const creatorCount = new Map()

  for (const item of candidates) {
    if (chosen.length >= limit) break
    if (!item?.url || !item?.sourceId) continue
    if (seenIds.has(item.sourceId) || seenUrls.has(item.url)) continue
    if (item.width && item.height && Math.min(item.width, item.height) < minEdge) continue

    const creatorKey = (item.creator || "").trim().toLowerCase()
    if (creatorKey && creatorKey !== "unknown" && creatorKey !== "anonymous") {
      const count = creatorCount.get(creatorKey) ?? 0
      if (count >= maxPerCreator) continue
      creatorCount.set(creatorKey, count + 1)
    }

    seenIds.add(item.sourceId)
    seenUrls.add(item.url)
    chosen.push(item)
  }
  return chosen
}

export function redirectRequest(url, location, headers) {
  const next = new URL(location, url)
  if (next.protocol !== "https:" || next.username || next.password) throw new Error("重定向地址无效")
  // 认证头只允许用于同源 API。
  return { url:next.href, headers:next.origin === new URL(url).origin ? headers : {} }
}

function requestBuffer(url, headers = {}, redirects = 4) {
  return new Promise((resolvePromise, reject) => {
    const req = https.get(
      url,
      {
        agent: false,
        timeout: 20000,
        headers: {
          "User-Agent": USER_AGENT,
          Connection: "close",
          ...headers,
        },
      },
      (res) => {
        const status = res.statusCode ?? 0
        if ([301, 302, 303, 307, 308].includes(status) && res.headers.location && redirects > 0) {
          res.resume()
          try {
            const next = redirectRequest(url, res.headers.location, headers)
            requestBuffer(next.url, next.headers, redirects - 1).then(resolvePromise, reject)
          } catch (e) { reject(e) }
          return
        }
        if (status < 200 || status >= 300) {
          res.resume()
          reject(new Error(`HTTP ${status}`))
          return
        }
        const chunks = []
        let total = 0
        const maxBytes = 25 * 1024 * 1024
        res.on("data", (chunk) => {
          total += chunk.length
          if (total > maxBytes) {
            req.destroy(new Error("文件超过 25 MB 上限"))
            return
          }
          chunks.push(chunk)
        })
        res.on("end", () => resolvePromise({ buffer: Buffer.concat(chunks), contentType: res.headers["content-type"] || "" }))
        res.on("error", reject)
      },
    )
    req.on("timeout", () => req.destroy(new Error("请求超时")))
    req.on("error", reject)
  })
}

async function fetchJson(url, headers = {}) {
  const { buffer } = await requestBuffer(url, { Accept: "application/json", ...headers })
  return JSON.parse(buffer.toString("utf8"))
}

async function queryOpenverse(category, query, pageSize = 20) {
  const url = `https://api.openverse.org/v1/images/?q=${encodeURIComponent(query)}&license=cc0,pdm&page_size=${pageSize}`
  try {
    const data = await fetchJson(url)
    return (data.results ?? [])
      .filter((r) => r.url && ["cc0", "pdm"].includes(String(r.license || "").toLowerCase()))
      .map((r) => ({
        category,
        provider: "openverse",
        sourceId: `openverse:${r.id}`,
        title: String(r.title || "Untitled").trim(),
        creator: String(r.creator || "unknown").trim(),
        license: String(r.license || "cc0").toUpperCase(),
        pageUrl: String(r.foreign_landing_url || r.url),
        url: String(r.url),
        width: Number(r.width) || 0,
        height: Number(r.height) || 0,
      }))
  } catch (e) {
    console.warn(`  [Openverse] 查询 "${query}" 跳过：${e.message}`)
    return []
  }
}

async function queryCleveland(category, query, limit = 20) {
  const url = `https://openaccess-api.clevelandart.org/api/artworks/?cc0=1&has_image=1&q=${encodeURIComponent(query)}&limit=${limit}`
  try {
    const data = await fetchJson(url)
    return (data.data ?? [])
      .filter((r) => r.images?.print?.url || r.images?.web?.url)
      .map((r) => {
        const web = r.images?.web
        const print = r.images?.print
        const webOk = web?.url && Math.min(Number(web.width) || 0, Number(web.height) || 0) >= 800
        const img = webOk ? web : print?.url ? print : web
        const creator = r.creators?.[0]?.description || `cma-anon:${r.id}`
        return {
          category,
          provider: "cma",
          sourceId: `cma:${r.id}`,
          title: String(r.title || "Untitled").trim(),
          creator: String(creator).trim(),
          license: "CC0",
          pageUrl: String(r.url || `https://www.clevelandart.org/art/${r.accession_number || r.id}`),
          url: String(img.url),
          width: Number(img.width) || 0,
          height: Number(img.height) || 0,
        }
      })
  } catch (e) {
    console.warn(`  [CMA] 查询 "${query}" 跳过：${e.message}`)
    return []
  }
}

async function queryPexels(category, query, perPage = 15) {
  const key = process.env.PEXELS_API_KEY
  if (!key) return []
  const url = `https://api.pexels.com/v1/search?query=${encodeURIComponent(query)}&per_page=${perPage}`
  try {
    const data = await fetchJson(url, { Authorization: key })
    return (data.photos ?? []).map((p) => ({
      category,
      provider: "pexels",
      sourceId: `pexels:${p.id}`,
      title: String(p.alt || `Pexels #${p.id}`).trim(),
      creator: String(p.photographer || "unknown").trim(),
      license: "Pexels License",
      pageUrl: String(p.url || ""),
      url: String(p.src?.large2x || p.src?.large || p.src?.original || ""),
      width: Number(p.width) || 0,
      height: Number(p.height) || 0,
    }))
  } catch (e) {
    console.warn(`  [Pexels] 查询 "${query}" 跳过：${e.message}`)
    return []
  }
}

async function queryUnsplash(category, query, perPage = 15) {
  const key = process.env.UNSPLASH_ACCESS_KEY
  if (!key) return []
  const url = `https://api.unsplash.com/search/photos?query=${encodeURIComponent(query)}&per_page=${perPage}`
  try {
    const data = await fetchJson(url, { Authorization: `Client-ID ${key}` })
    return (data.results ?? []).map((p) => ({
      category,
      provider: "unsplash",
      sourceId: `unsplash:${p.id}`,
      title: String(p.alt_description || p.description || `Unsplash #${p.id}`).trim(),
      creator: String(p.user?.name || "unknown").trim(),
      license: "Unsplash License",
      pageUrl: String(p.links?.html || ""),
      url: String(p.urls?.regular || p.urls?.full || ""),
      width: Number(p.width) || 0,
      height: Number(p.height) || 0,
    }))
  } catch (e) {
    console.warn(`  [Unsplash] 查询 "${query}" 跳过：${e.message}`)
    return []
  }
}

async function gatherForCategory(category) {
  if (category === "poster") {
    const groups = await Promise.all([
      queryCleveland("poster", "poster", 25),
      queryCleveland("poster", "lithograph", 25),
      queryOpenverse("poster", "poster illustration", 25),
      queryOpenverse("poster", "botanical print", 25),
      queryOpenverse("poster", "typography print", 25),
    ])
    return groups.flat()
  }
  if (category === "photo") {
    const groups = await Promise.all([
      queryOpenverse("photo", "architecture", 25),
      queryOpenverse("photo", "still life", 25),
      queryOpenverse("photo", "minimalist", 25),
      queryCleveland("photo", "photograph", 20),
      queryPexels("photo", "minimal architecture shadow", 15),
      queryUnsplash("photo", "editorial still life shadow", 15),
    ])
    return groups.flat()
  }
  if (category === "packaging") {
    const groups = await Promise.all([
      queryOpenverse("packaging", "bottle", 25),
      queryOpenverse("packaging", "packaging", 25),
      queryOpenverse("packaging", "ceramic", 25),
      queryCleveland("packaging", "bottle", 15),
      queryPexels("packaging", "minimal cosmetic bottle packaging", 15),
      queryUnsplash("packaging", "minimal product bottle packaging", 15),
    ])
    return groups.flat()
  }
  return []
}

function scanExistingStaging(outDir) {
  const existingHashes = new Set()
  for (const sub of Object.values(CATEGORY_DIRS)) {
    const dir = join(outDir, sub)
    if (!existsSync(dir)) continue
    for (const name of readdirSync(dir)) {
      const full = join(dir, name)
      if (!statSync(full).isFile() || !IMAGE_EXTS.has(extname(name).toLowerCase())) continue
      const digest = createHash("sha256").update(readFileSync(full)).digest("hex")
      existingHashes.add(digest)
    }
  }
  const creditsFile = join(outDir, "credits.json")
  const existingCredits = existsSync(creditsFile) ? JSON.parse(readFileSync(creditsFile, "utf8")) : []
  const existingIds = new Set(existingCredits.map((c) => c.sourceId).filter(Boolean))
  const existingUrls = new Set(existingCredits.map((c) => c.url).filter(Boolean))
  return { existingHashes, existingCredits, existingIds, existingUrls }
}

function ensureDirs(outDir) {
  mkdirSync(outDir, { recursive: true })
  for (const [cat, sub] of Object.entries(CATEGORY_DIRS)) {
    const dir = join(outDir, sub)
    mkdirSync(dir, { recursive: true })
    if (cat === "web" && !existsSync(join(dir, "README.txt"))) {
      writeFileSync(
        join(dir, "README.txt"),
        "网页设计（02_web）缺少纯首屏 CC0 公共接口。逛 Siteinspire / Godly / 优质个人网站时，直接截图或右键复制图片后在 TasteOS「我的收藏」按 Ctrl+V 即可一键入库。\n",
        "utf8",
      )
    }
  }
}

function safeFileSlug(raw) {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64)
}

function parseCli(argv) {
  let out = DEFAULT_OUT
  let execute = false
  let perCategory = 12
  let minEdge = 800
  let maxPerCreator = 3
  let categories = ["poster", "photo", "packaging"]

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === "--execute") execute = true
    else if (arg === "--dry-run") execute = false
    else if (arg === "--out" && argv[i + 1]) out = argv[++i]
    else if (arg === "--per-category" && argv[i + 1]) perCategory = Math.max(1, Number(argv[++i]) || 12)
    else if (arg === "--min-edge" && argv[i + 1]) minEdge = Math.max(300, Number(argv[++i]) || 800)
    else if (arg === "--max-per-creator" && argv[i + 1]) maxPerCreator = Math.max(1, Number(argv[++i]) || 3)
    else if (arg === "--categories" && argv[i + 1]) {
      categories = argv[++i]
        .split(",")
        .map((s) => s.trim())
        .filter((c) => ["poster", "photo", "packaging"].includes(c))
    }
  }
  return { out, execute, perCategory, minEdge, maxPerCreator, categories }
}

async function main() {
  const opts = parseCli(process.argv.slice(2))
  const outDir = assertSafeOutputDir(isAbsolute(opts.out) ? opts.out : resolve(opts.out))
  const { existingHashes, existingCredits, existingIds, existingUrls } = existsSync(outDir)
    ? scanExistingStaging(outDir)
    : { existingHashes: new Set(), existingCredits: [], existingIds: new Set(), existingUrls: new Set() }

  console.log("=== TasteOS 合规开放素材预检与拉取 ===")
  console.log(`目标暂存目录：${outDir}（独立于仓库四库）`)
  console.log(`模式：${opts.execute ? "执行下载 (--execute)" : "仅预检 (--dry-run)"} | 最小短边：${opts.minEdge}px | 单作者上限：${opts.maxPerCreator}`)
  console.log(`启用来源：Openverse (CC0/PDM) + Cleveland Museum of Art (CC0)` +
    (process.env.PEXELS_API_KEY ? " + Pexels" : "") +
    (process.env.UNSPLASH_ACCESS_KEY ? " + Unsplash" : ""))

  const pickedByCat = {}
  for (const cat of opts.categories) {
    const raw = await gatherForCategory(cat)
    // 拉取 2 倍候选以应对实际图像尺寸校验与网图失败折损
    const filtered = filterCandidates(raw, {
      minEdge: opts.minEdge,
      maxPerCreator: opts.maxPerCreator,
      existingIds,
      existingUrls,
      limit: opts.execute ? opts.perCategory * 2 : opts.perCategory,
    })
    pickedByCat[cat] = filtered
    console.log(`  [${cat}] 检索到 ${raw.length} 条 -> 预检保留 ${Math.min(filtered.length, opts.perCategory)} 条候选`)
  }

  if (!opts.execute) {
    console.log("\n当前为 --dry-run 预检，未创建或下载文件。确认后加 --execute 即可落盘。")
    return
  }

  ensureDirs(outDir)
  const credits = [...existingCredits]
  let savedTotal = 0
  let skippedLowRes = 0
  let skippedDup = 0
  let failed = 0

  for (const cat of opts.categories) {
    const subDir = join(outDir, CATEGORY_DIRS[cat])
    let savedHere = 0
    for (const item of pickedByCat[cat]) {
      if (savedHere >= opts.perCategory) break
      try {
        await wait(350)
        const { buffer } = await requestBuffer(item.url)
        const dims = parseImageDimensions(buffer)
        if (!dims || Math.min(dims.width, dims.height) < opts.minEdge) {
          skippedLowRes++
          continue
        }
        const sha256 = createHash("sha256").update(buffer).digest("hex")
        if (existingHashes.has(sha256)) {
          skippedDup++
          continue
        }
        existingHashes.add(sha256)
        existingIds.add(item.sourceId)
        existingUrls.add(item.url)

        const fileName = `${safeFileSlug(item.sourceId)}.${dims.ext}`
        const filePath = join(subDir, fileName)
        writeFileSync(filePath, buffer, {flag:"wx"})
        credits.push({
          file: join(CATEGORY_DIRS[cat], fileName),
          category: cat,
          provider: item.provider,
          sourceId: item.sourceId,
          title: item.title,
          creator: item.creator,
          license: item.license,
          width: dims.width,
          height: dims.height,
          sha256,
          url: item.url,
          pageUrl: item.pageUrl,
          fetchedAt: new Date().toISOString(),
        })
        savedHere++
        savedTotal++
        console.log(`  + [${cat}] ${fileName} (${dims.width}x${dims.height}, ${item.license})`)
      } catch (e) {
        failed++
        console.warn(`  ! [${cat}] 下载失败 (${item.sourceId})：${e.message}`)
      }
    }
  }

  writeFileSync(join(outDir, "credits.json"), JSON.stringify(credits, null, 2) + "\n", "utf8")
  if (!existsSync(join(outDir, "README.txt"))) writeFileSync(
    join(outDir, "README.txt"),
    [
      "TasteOS 外部合规参考素材暂存库",
      "==============================",
      "1. 本目录完全独立于 TasteOS 仓库既有测试/校准/留出图库。",
      "2. 建议先在 01_poster / 03_packaging / 04_photo 中筛选真正喜欢的作品，再拖入 TasteOS「我的收藏」。",
      "3. 02_web 请在日常浏览网页设计站时截图/复制图片，切到 TasteOS「我的收藏」按 Ctrl+V 一键入库。",
      "4. 全部来源许可与作者署名已记录于同目录 credits.json。",
      "",
    ].join("\n"),
    "utf8",
  )

  console.log(`\n=== 拉取完成：新增 ${savedTotal} 张（累计 ${credits.length} 张） | 低清过滤 ${skippedLowRes} | 重复跳过 ${skippedDup} | 失败 ${failed} ===`)
  console.log(`许可清单已更新：${join(outDir, "credits.json")}`)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => {
    console.error("执行失败：", e)
    process.exit(1)
  })
}
