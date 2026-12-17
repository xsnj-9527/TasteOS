// M3.4 留出集 A/B/C/D 预测运行器：物理隔离人类答案，支持 --dry-run / --mock / --execute。
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { request as httpsRequest } from "node:https"
import { dirname, join, resolve, relative, isAbsolute } from "node:path"
import {
  buildArmPrompt,
  computeHoldoutDigest,
  computeProfileDigest,
  sealPredictions,
  seededShufflePairs,
  toCanonicalPredictionChoice,
} from "../src/holdout.ts"

const args = process.argv.slice(2)
// 物理盲测红线：预测脚本严禁接收任何人类答案参数。
for (const forbidden of ["--answers", "-a", "--answer", "--sealed-answers"]) {
  if (args.includes(forbidden)) {
    console.error(`盲测违禁参数 ${forbidden}：预测阶段严禁读取人类答案文件。`)
    process.exit(1)
  }
}

function flag(name) {
  const i = args.indexOf(name)
  return i >= 0 && i + 1 < args.length ? args[i + 1] : null
}

const holdoutDir = flag("--dir") ?? "assets/holdout/v1"
const profilePath = flag("--profile")
const outPath = flag("--out") ?? "src-tauri/target/m34-predictions-sealed.json"
const seed = Number(flag("--seed") ?? 20261215)
const armsRaw = (flag("--arms") ?? "A,B,C,D").split(",").map((s) => s.trim().toUpperCase())
const arms = armsRaw.filter((a) => ["A", "B", "C", "D"].includes(a))
assert(Number.isSafeInteger(seed), "seed 必须为整数")
assert(new Set(arms).size === armsRaw.length, "实验组重复或无效")
assert(arms.length > 0, "--arms 必须包含 A/B/C/D 之一")

const executeMode = args.includes("--execute")
const mockMode = args.includes("--mock")
const dryRunMode = args.includes("--dry-run") || (!executeMode && !mockMode)
assert(!(executeMode && mockMode), "--execute 与 --mock 不能同时使用")
assert(profilePath, "必须通过 --profile <snapshot.json> 指定 M3.4 用户档案快照")

const manifestPath = join(holdoutDir, "manifest.json")
assert(existsSync(manifestPath), `缺少留出集清单：${manifestPath}`)
assert(existsSync(profilePath), `缺少档案快照文件：${profilePath}`)

const manifest = JSON.parse(readFileSync(manifestPath, "utf8"))
const snapshot = JSON.parse(readFileSync(profilePath, "utf8"))
assert(Array.isArray(manifest.pairs) && manifest.pairs.length > 0, "留出集为空")
assert.equal(snapshot.schema, 1, "不支持的档案快照版本")

const sha256 = (buf) => createHash("sha256").update(buf).digest("hex")
const fileByHash = new Map()
const profileHashes = new Set(snapshot.works.map(w => w.hash))
assert.equal(new Set(manifest.pairs.map(p => p.id)).size, manifest.pairs.length, "重复题号")
for (const pair of manifest.pairs) {
  for (const item of [pair.a, pair.b]) {
    const p = resolve(join(holdoutDir, item.file))
    const rel = relative(holdoutDir, p)
    assert(!rel.startsWith("..") && !isAbsolute(rel), "留出图片越出指定目录")
    assert(!profileHashes.has(item.sha256) && !fileByHash.has(item.sha256), "留出图片与档案或其他题目重复")
    assert(existsSync(p), `缺少留出图片：${p}`)
    const buf = readFileSync(p)
    assert.equal(sha256(buf), item.sha256, `${item.file} SHA-256 不一致`)
    assert.equal(buf.length, item.bytes, `${item.file} 字节数不一致`)
    fileByHash.set(item.sha256, p)
  }
}

const holdoutDigest = await computeHoldoutDigest(manifest)
const profileDigest = await computeProfileDigest(snapshot)
const shuffled = seededShufflePairs(manifest, seed)

const samplePrompts = Object.fromEntries(
  arms.map((arm) => [arm, buildArmPrompt(arm, { pairId: shuffled[0].pair.id, medium: shuffled[0].pair.medium, project: snapshot.project }, snapshot)]),
)

const totalCalls = arms.length * shuffled.length
const maxPerCallCny = 0.03
const conservativeCeilingCny = Math.round(totalCalls * maxPerCallCny * 100) / 100

const progressPath = outPath + ".progress.jsonl"
// 进度必须绑定到相同的数据、左右顺序、实验组和提示词版本。
const runId = sha256(JSON.stringify({holdoutDigest, profileDigest, seed, arms, samplePrompts, model:"deepseek-flash"}))
const doneMap = new Map()
let spent = 0
if (existsSync(progressPath)) {
  const positions = new Map(shuffled.map(sp => [sp.pair.id, sp.swapped]))
  for (const line of readFileSync(progressPath, "utf8").split(/\r?\n/).filter(Boolean)) {
    const {runId: previous, row} = JSON.parse(line)
    assert(previous === runId && row, "旧进度与本次任务不匹配，请另选输出路径")
    const key = row.arm + ":" + row.pairId
    assert(arms.includes(row.arm) && positions.has(row.pairId) && positions.get(row.pairId) === row.swapped && !doneMap.has(key), "无效或重复的预测进度")
    doneMap.set(key, row)
    const cost = row.usage?.highCny
    spent += Number.isFinite(cost) && cost > 0 ? cost : maxPerCallCny
  }
}

if (dryRunMode) {
  console.log(
    JSON.stringify(
      {
        mode: "dry-run",
        holdoutDigest,
        profileDigest,
        pairs: shuffled.length,
        arms,
        totalCalls,
        conservativePerCallCny: maxPerCallCny,
        conservativeBudgetCeilingCny: conservativeCeilingCny,
        promptLengths: Object.fromEntries(Object.entries(samplePrompts).map(([k, v]) => [k, v.length])),
        note: "零网络请求。如确认外部费用预算，请使用 --execute --confirm-budget <元>。",
      },
      null,
      2,
    ),
  )
  process.exit(0)
}

if (mockMode) {
  const predictions = []
  for (const arm of arms) {
    for (const sp of shuffled) {
      // 仅用于工程联调：按题号与实验臂确定性产生多样选择、弃答与对照差异，绝不依赖人类答案。
      const h = createHash("sha256").update(`${seed}:${arm}:${sp.pair.id}`).digest()
      let rawChoice = h[0] % 9 === 0 ? "abstain" : h[1] % 2 === 0 ? "left" : "right"
      if (arm === "C" && sp.order % 3 === 0) rawChoice = sp.swapped ? "right" : "left"
      if (arm === "D" && sp.order % 2 === 0) rawChoice = sp.swapped ? "right" : "left"
      const canonicalChoice = toCanonicalPredictionChoice(rawChoice, sp.swapped)
      predictions.push({
        arm,
        pairId: sp.pair.id,
        swapped: sp.swapped,
        rawChoice,
        canonicalChoice,
        confidence: rawChoice === "abstain" ? "low" : "medium",
        rationale: `[mock:${arm}] 基于 ${arm} 组上下文对 ${sp.pair.id} 作出的确定性离线模拟预测。`,
        citedEvidence: [arm === "A" ? "视觉对照" : `档案摘要:${profileDigest.slice(0, 8)}`],
        error: null,
        model: "mock-deterministic",
        reportedModel: "mock-deterministic",
        ms: 1,
        usage: { input: 0, hits: 0, output: 0, highCny: 0 },
      })
    }
  }
  const sealed = await sealPredictions(holdoutDigest, profileDigest, seed, "mock-deterministic", arms, predictions)
  mkdirSync(dirname(outPath), { recursive: true })
  writeFileSync(outPath, JSON.stringify(sealed, null, 2))
  console.log(
    `已生成 M3.4 离线模拟封存预测 ${outPath}（${predictions.length} 条，predictionSeal=${sealed.predictionSeal.slice(0, 12)}）`,
  )
  process.exit(0)
}

// --execute 真实调用官方 DeepSeek deepseek-flash（需显式 --confirm-budget）
const confirmBudgetRaw = flag("--confirm-budget")
const budgetLimit = Number(confirmBudgetRaw)
assert(
  confirmBudgetRaw !== null && Number.isFinite(budgetLimit) && budgetLimit > 0,
  "真实执行 --execute 必须显式传入正数预算 --confirm-budget <人民币元>",
)
const apiKey = (process.env.DEEPSEEK_API_KEY ?? "").trim()
assert(apiKey.length > 0, "未在环境变量中检测到 DEEPSEEK_API_KEY")

function httpsJson(method, urlStr, headers, bodyObj, timeoutMs = 90000) {
  return new Promise((resolveReq, rejectReq) => {
    const bodyText = bodyObj !== null ? JSON.stringify(bodyObj) : null
    const req = httpsRequest(
      urlStr,
      {
        method,
        agent: false,
        timeout: timeoutMs,
        headers: {
          ...headers,
          Connection: "close",
          ...(bodyText !== null
            ? { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(bodyText) }
            : {}),
        },
      },
      (res) => {
        const chunks = []
        res.on("data", (c) => chunks.push(c))
        res.on("end", () => {
          const text = Buffer.concat(chunks).toString("utf8")
          resolveReq({ status: res.statusCode ?? 0, text })
        })
      },
    )
    req.on("timeout", () => req.destroy(new Error(`请求超时 (${timeoutMs}ms)`)))
    req.on("error", rejectReq)
    if (bodyText !== null) req.write(bodyText)
    req.end()
  })
}

const modelId = "deepseek-flash"
const modelsRes = await httpsJson(
  "GET",
  "https://api.deepseek.com/models",
  { Authorization: `Bearer ${apiKey}` },
  null,
  20000,
)
if (modelsRes.status < 200 || modelsRes.status >= 300) {
  throw new Error(`DeepSeek 能力检查失败：HTTP ${modelsRes.status}`)
}
const modelsJson = JSON.parse(modelsRes.text)
const flashInfo = (modelsJson.data ?? []).find((m) => m.id === modelId)
if (!flashInfo || !(flashInfo.input_modalities ?? []).includes("image")) {
  throw new Error(`模型 ${modelId} 视觉输入能力不可用`)
}

const pyThumb = `
import base64, io, json, sys
from PIL import Image
paths = json.loads(sys.stdin.read())
out = {}
for p in paths:
    with Image.open(p) as im:
        rgb = im.convert("RGB")
        if max(rgb.size) > 768:
            rgb.thumbnail((768, 768), Image.Resampling.LANCZOS)
        buf = io.BytesIO()
        rgb.save(buf, format="JPEG", quality=88)
        out[p] = base64.b64encode(buf.getvalue()).decode("ascii")
sys.stdout.write(json.dumps(out))
`

function encode768(paths) {
  const input = JSON.stringify([...new Set(paths)])
  const opts = { input, encoding: "utf8", maxBuffer: 200 * 1024 * 1024 }
  const py = process.env.PYTHON || "python"
  try {
    return JSON.parse(execFileSync(py, ["-X", "utf8", "-c", pyThumb], opts))
  } catch {
    return JSON.parse(execFileSync("python3", ["-X", "utf8", "-c", pyThumb], opts))
  }
}

const thumbByPath = encode768([...fileByHash.values()])
mkdirSync(dirname(outPath), { recursive: true })
for (const arm of arms) {
  for (const sp of shuffled) {
    const k = `${arm}:${sp.pair.id}`
    if (doneMap.has(k)) continue
    if (spent + maxPerCallCny > budgetLimit + 1e-6) {
      throw new Error(`即将超出预设预算上限 ¥${budgetLimit.toFixed(2)}（已累计 ¥${spent.toFixed(4)}），已中止后续请求`)
    }

    const prompt = buildArmPrompt(
      arm,
      { pairId: sp.pair.id, medium: sp.pair.medium, project: snapshot.project },
      snapshot,
    )
    const leftB64 = thumbByPath[fileByHash.get(sp.left.sha256)]
    const rightB64 = thumbByPath[fileByHash.get(sp.right.sha256)]
    const body = {
      model: modelId,
      max_tokens: 600,
      thinking: { type: "disabled" },
      temperature: 0,
      response_format: { type: "json_object" },
      stream: false,
      messages: [
        {
          role: "user",
          content: [
            { type: "text", text: prompt },
            { type: "image_url", image_url: { url: `data:image/jpeg;base64,${leftB64}`, detail: "original" } },
            { type: "image_url", image_url: { url: `data:image/jpeg;base64,${rightB64}`, detail: "original" } },
          ],
        },
      ],
    }

    const t0 = Date.now()
    let row
    let res = null
    let netErr = null
    try {
      res = await httpsJson(
        "POST",
        "https://api.deepseek.com/chat/completions",
        { Authorization: `Bearer ${apiKey}` },
        body,
        90000,
      )
    } catch (err) {
      netErr = err
    }
    const ms = Date.now() - t0
    if (res && (res.status === 401 || res.status === 402)) {
      throw new Error(`致命 HTTP ${res.status}，已熔断停止`)
    }
    if (netErr || !res || res.status < 200 || res.status >= 300) {
      row = {
        arm,
        pairId: sp.pair.id,
        swapped: sp.swapped,
        rawChoice: null,
        canonicalChoice: null,
        rationale: "",
        citedEvidence: [],
        error: netErr ? `网络错误: ${String(netErr).slice(0, 100)}` : `HTTP ${res?.status ?? 0}`,
        model: modelId,
        reportedModel: null,
        ms,
        usage: null,
      }
      spent += maxPerCallCny
    } else {
      const json = JSON.parse(res.text)
      const u = json.usage ?? {}
      const inp = Number(u.prompt_tokens ?? 0)
      const outTok = Number(u.completion_tokens ?? 0)
      const hits = Number(u.prompt_cache_hit_tokens ?? u.prompt_tokens_details?.cached_tokens ?? 0)
      const miss = Number(u.prompt_cache_miss_tokens ?? Math.max(0, inp - hits))
      const highCny = Math.round(((miss * 2 + hits * 0.04 + outTok * 8) / 1_000_000) * 1e8) / 1e8
      const usage = { input: inp, hits, output: outTok, highCny }
      spent += Number.isFinite(highCny) && highCny > 0 ? highCny : maxPerCallCny
      try {
        const parsed = JSON.parse(json.choices[0].message.content)
        const rawChoice = parsed.choice
        if (!["left", "right", "abstain"].includes(rawChoice)) {
          throw new Error("无效 choice 字段")
        }
        row = {
          arm,
          pairId: sp.pair.id,
          swapped: sp.swapped,
          rawChoice,
          canonicalChoice: toCanonicalPredictionChoice(rawChoice, sp.swapped),
          confidence: ["high", "medium", "low"].includes(parsed.confidence) ? parsed.confidence : "medium",
          rationale: String(parsed.rationale ?? "").slice(0, 200),
          citedEvidence: Array.isArray(parsed.citedEvidence)
            ? parsed.citedEvidence.map(String).slice(0, 6)
            : [],
          error: null,
          model: modelId,
          reportedModel: json.model ?? null,
          ms,
          usage,
        }
      } catch (err) {
        row = {
          arm,
          pairId: sp.pair.id,
          swapped: sp.swapped,
          rawChoice: null,
          canonicalChoice: null,
          rationale: "",
          citedEvidence: [],
          error: String(err).slice(0, 120),
          model: modelId,
          reportedModel: json.model ?? null,
          ms,
          usage,
        }
      }
    }
    doneMap.set(k, row)
    writeFileSync(progressPath, JSON.stringify({runId, row}) + "\n", { flag: "a" })
    if (doneMap.size % 10 === 0 || row.error) {
      console.log(`[${doneMap.size}/${totalCalls}] ${k} ${row.error ? "ERR(" + row.error + ")" : row.canonicalChoice} ${ms}ms cum=¥${spent.toFixed(4)}`)
    }
  }
}

const predictions = arms.flatMap((arm) => shuffled.map((sp) => doneMap.get(`${arm}:${sp.pair.id}`)))
const sealed = await sealPredictions(holdoutDigest, profileDigest, seed, modelId, arms, predictions)
writeFileSync(outPath, JSON.stringify(sealed, null, 2))
console.log(`已完成真实封存预测 ${outPath}（${predictions.length} 条，累计估算 ¥${spent.toFixed(6)}）`)
