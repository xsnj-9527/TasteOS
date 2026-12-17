// M3.4 阶段一全链路端到端验证（合成临时留出集 -> 防泄漏门控 -> 桌面只读导出 -> 断网盲答封存 -> A/B/C/D 模拟预测 -> 离线揭示对比报告）
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { DatabaseSync } from "node:sqlite"
import { pathToFileURL } from "node:url"
import { chromium } from "playwright-core"
import { verifyAnswerSeal } from "../src/holdout.ts"

const tmpRoot = mkdtempSync(join(tmpdir(), "tasteos-m34-"))
const holdoutDir = join(tmpRoot, "holdout")
const badHoldoutDir = join(tmpRoot, "bad-holdout")
const dbPath = join(tmpRoot, "personal.sqlite3")
const profilePath = join(tmpRoot, "profile.json")
const answerHtml = join(tmpRoot, "answer.html")
const answersJson = join(tmpRoot, "answers-sealed.json")
const predsJson = join(tmpRoot, "predictions-sealed.json")
const reportHtml = join(tmpRoot, "report.html")
const reportJson = join(tmpRoot, "report.json")

function runPython(script, input) {
  const opts = { input, encoding: "utf8", maxBuffer: 50 * 1024 * 1024 }
  const py = process.env.PYTHON || "python"
  try {
    return execFileSync(py, ["-X", "utf8", "-c", script], opts)
  } catch {
    return execFileSync("python3", ["-X", "utf8", "-c", script], opts)
  }
}

function runNode(scriptArgs) {
  return execFileSync(process.execPath, scriptArgs, { encoding: "utf8" })
}

try {
  mkdirSync(holdoutDir, { recursive: true })
  mkdirSync(badHoldoutDir, { recursive: true })

  // 1. 生成 6 组 12 张互异视觉结构合成图（绝不触碰仓库 assets/）
  const genPy = `
import hashlib, json, math, os, sys
from PIL import Image, ImageDraw

out_dir = sys.argv[1]
pairs = []
for g in range(6):
    pair = {"id": f"m34-s{g+1:02d}", "medium": "海报" if g % 2 == 0 else "摄影"}
    for side_idx, side in enumerate(["a", "b"]):
        img = Image.new("RGB", (320, 240), ((37 * (g*2+side_idx+1)) % 200 + 25, (61 * (g+side_idx+2)) % 200 + 20, (89 * (side_idx*3+g+1)) % 200 + 20))
        draw = ImageDraw.Draw(img)
        seed = g * 10 + side_idx * 7 + 1
        for k in range(5):
            x0 = (seed * 31 + k * 47 + side_idx * 90) % 240
            y0 = (seed * 19 + k * 37) % 160
            x1 = x0 + 40 + ((k * 17 + side_idx * 25) % 80)
            y1 = y0 + 35 + ((k * 23 + g * 15) % 70)
            col = ((k*53 + seed*17) % 230, (k*97 + side_idx*110) % 230, (k*71 + g*40) % 230)
            if (g + side_idx + k) % 2 == 0:
                draw.rectangle([x0, y0, x1, y1], fill=col)
            else:
                draw.ellipse([x0, y0, x1, y1], fill=col)
        fname = f"s{g+1:02d}-{side}.jpg"
        fpath = os.path.join(out_dir, fname)
        img.save(fpath, format="JPEG", quality=90)
        data = open(fpath, "rb").read()
        pair[side] = {
            "id": f"s{g+1:02d}-{side}",
            "file": fname,
            "sha256": hashlib.sha256(data).hexdigest(),
            "bytes": len(data),
            "width": 320,
            "height": 240,
        }
    pairs.append(pair)
with open(os.path.join(out_dir, "manifest.json"), "w", encoding="utf-8") as fh:
    json.dump({"version": "m34-e2e-synthetic", "created": "2026-12-15", "pairs": pairs}, fh, indent=2)
print("OK")
`
  const pyOut = runPython(genPy.replace("sys.argv[1]", JSON.stringify(holdoutDir)))
  assert(pyOut.includes("OK"))

  const auditClean = runNode(["tools/audit-holdout.mjs", "--dir", holdoutDir])
  assert(auditClean.includes("通过（零泄漏）"))

  // 2. 构造复用了工程测试图哈希的泄漏集，确认被严格拦截
  const cleanManifest = JSON.parse(readFileSync(join(holdoutDir, "manifest.json"), "utf8"))
  const leakManifest = structuredClone(cleanManifest)
  const leakedSrc = "tests/fixtures/m25/poster-1.png"
  const leakedBuf = readFileSync(leakedSrc)
  copyFileSync(leakedSrc, join(badHoldoutDir, "leak.png"))
  for (const pair of leakManifest.pairs) {
    for (const s of ["a", "b"]) {
      copyFileSync(join(holdoutDir, pair[s].file), join(badHoldoutDir, pair[s].file))
    }
  }
  const { createHash } = await import("node:crypto")
  leakManifest.pairs[0].a = {
    id: "leak",
    file: "leak.png",
    sha256: createHash("sha256").update(leakedBuf).digest("hex"),
    bytes: leakedBuf.length,
    width: 1,
    height: 1,
  }
  writeFileSync(join(badHoldoutDir, "manifest.json"), JSON.stringify(leakManifest, null, 2))
  assert.throws(() => runNode(["tools/audit-holdout.mjs", "--dir", badHoldoutDir]))

  // 3. 验证只读 SQLite 个人档案导出（含工程轮次隔离）
  const obsNine = JSON.parse(readFileSync("tests/fixtures/m31.json", "utf8"))
  const db = new DatabaseSync(dbPath)
  db.exec(`
    CREATE TABLE works(id INTEGER PRIMARY KEY, path TEXT NOT NULL, hash TEXT, colors TEXT, version INTEGER, note TEXT);
    CREATE TABLE observations(id INTEGER PRIMARY KEY, work_id INTEGER NOT NULL, hash TEXT NOT NULL, model TEXT NOT NULL, sampler INTEGER NOT NULL, schema_v INTEGER NOT NULL, review TEXT, result TEXT);
    CREATE TABLE taste_events(id INTEGER PRIMARY KEY, topic TEXT NOT NULL, saved INTEGER NOT NULL, undone INTEGER, data TEXT NOT NULL);
    CREATE TABLE calibration(id TEXT PRIMARY KEY, revision INTEGER NOT NULL, data TEXT NOT NULL);
  `)
  db.prepare("INSERT INTO works VALUES(1, ?, 'h-work-1', ?, 1, '丝网质感参考')").run(
    "C:\\private\\user\\poster-ref.jpg",
    JSON.stringify(["#28463A", "#F4F1E5"]),
  )
  db.prepare("INSERT INTO observations VALUES(1, 1, 'h-work-1', 'deepseek-flash', 1, 4, NULL, ?)").run(
    JSON.stringify({ fields: obsNine }),
  )
  db.prepare("INSERT INTO taste_events VALUES(1, 'poster/shape/organic', 1700000000, NULL, ?)").run(
    JSON.stringify({
      state: "confirmed",
      direction: "prefer",
      text: "我喜欢海报中的有机曲线",
      project: "",
      basis: { total: 1, valid: 1, applicable: 1, support: [1], conflicts: [] },
    }),
  )
  db.prepare("INSERT INTO calibration VALUES('eng-old', 1, ?)").run(
    JSON.stringify({
      id: "eng-old",
      revision: 1,
      project: "",
      corpus: "engineering",
      started: 100,
      current: null,
      votes: [],
      decisions: [],
    }),
  )
  db.close()

  const exportLog = runNode(["tools/export-m34-profile.mjs", "--desktop", "--db", dbPath, "--out", profilePath])
  assert(exportLog.includes("隔离工程轮次 1"))
  const exportedSnap = JSON.parse(readFileSync(profilePath, "utf8"))
  assert.equal(exportedSnap.works[0].name, "收藏 1")
  assert.doesNotMatch(JSON.stringify(exportedSnap), /poster-ref\.jpg|丝网质感参考/)
  assert(!JSON.stringify(exportedSnap).includes("C:\\\\private"))

  // 4. 构建盲答页并在无头 Edge 离线完成全流程交互、刷新续答、窄屏与封存导出
  runNode(["tools/build-m34-answer.mjs", "--dir", holdoutDir, "--out", answerHtml, "--seed", "20261215"])

  const browser = await chromium.launch({ channel: "msedge", headless: true })
  try {
    const page = await browser.newPage({ offline: true, viewport: { width: 1280, height: 860 }, acceptDownloads: true })
    page.setDefaultTimeout(5000)
    const errors = []
    page.on("pageerror", (e) => errors.push(e.message))
    page.on("request", (req) => {
      if (/^https?:/.test(req.url())) errors.push(req.url())
    })

    await page.goto(pathToFileURL(answerHtml).href)
    await page.getByRole("button", { name: "开始盲答" }).click()
    await page.locator(".ref-head").getByText("已完成 0 / 6 组").waitFor()

    await page.keyboard.press("1")
    await page.locator(".ref-head").getByText("已完成 1 / 6 组").waitFor()
    await page.keyboard.press("z")
    await page.locator(".ref-head").getByText("已完成 0 / 6 组").waitFor()

    await page.keyboard.press("ArrowLeft")
    await page.locator(".ref-head").getByText("已完成 1 / 6 组").waitFor()

    await page.reload()
    await page.getByRole("button", { name: "继续盲答" }).click()
    await page.locator(".ref-head").getByText("已完成 1 / 6 组").waitFor()

    await page.setViewportSize({ width: 390, height: 760 })
    assert(await page.evaluate(() => document.body.scrollWidth <= innerWidth), "盲答页 390px 窄屏超宽")
    await page.setViewportSize({ width: 1280, height: 860 })

    for (const k of ["ArrowRight", "ArrowLeft", "2", "b", "n"]) {
      await page.keyboard.press(k)
    }

    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.getByRole("button", { name: "封存并导出答案" }).click(),
    ])
    await download.saveAs(answersJson)
    await page.getByTestId("answer-seal").waitFor()

    const sealedAns = JSON.parse(readFileSync(answersJson, "utf8"))
    assert.deepEqual(await verifyAnswerSeal(sealedAns), { ok: true })
    assert.equal(sealedAns.answers.length, 6)

    // 5. dry-run 与 mock 预测（且验证禁止传人类答案）
    assert.throws(() =>
      runNode(["tools/run-m34-predict.mjs", "--dir", holdoutDir, "--profile", profilePath, "--answers", answersJson]),
    )
    const dryLog = JSON.parse(runNode(["tools/run-m34-predict.mjs", "--dir", holdoutDir, "--profile", profilePath, "--dry-run", "--out", predsJson]))
    assert.equal(dryLog.totalCalls, 24)
    const stalePath = join(tmpRoot,"stale.json")
    writeFileSync(stalePath + ".progress.jsonl", JSON.stringify({runId:"old",row:{}}))
    assert.throws(() => runNode(["tools/run-m34-predict.mjs", "--dir", holdoutDir, "--profile", profilePath, "--dry-run", "--out", stalePath]), /旧进度与本次任务不匹配/)
    runNode(["tools/run-m34-predict.mjs", "--dir", holdoutDir, "--profile", profilePath, "--mock", "--out", predsJson])

    // 6. 篡改拦截 + 正常生成离线报告 + 无头 Edge 核验渲染
    const badAnswers = join(tmpRoot, "tampered.json")
    const tamperedObj = structuredClone(sealedAns)
    tamperedObj.answers[0].canonicalChoice = tamperedObj.answers[0].canonicalChoice === "a" ? "b" : "a"
    writeFileSync(badAnswers, JSON.stringify(tamperedObj))
    assert.throws(() =>
      runNode(["tools/build-m34-report.mjs", "--dir", holdoutDir, "--answers", badAnswers, "--predictions", predsJson, "--out", reportHtml]),
    )

    runNode([
      "tools/build-m34-report.mjs",
      "--dir",
      holdoutDir,
      "--answers",
      answersJson,
      "--predictions",
      predsJson,
      "--out",
      reportHtml,
      "--json-out",
      reportJson,
    ])

    await page.goto(pathToFileURL(reportHtml).href)
    await page.getByText("双向 SHA-256 封存校验已通过").waitFor()
    await page.getByText(/单人留出实验结果仅代表该测试用户/).waitFor()
    assert.equal(await page.locator(".m34-table tbody tr").count(), 4)
    assert.equal(await page.locator(".m34-comp-card").count(), 3)

    assert.deepEqual(errors, [])
    console.log("M3.4 阶段一全链路通过：防泄漏拦截、只读档案导出、离线盲答封存、四组模拟预测、防篡改揭示与对比报告均无报错")
  } finally {
    await browser.close()
  }
} finally {
  rmSync(tmpRoot, { recursive: true, force: true })
}
