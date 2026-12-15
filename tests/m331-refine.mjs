import assert from "node:assert/strict"
import { pathToFileURL } from "node:url"
import { chromium } from "playwright-core"

const browser = await chromium.launch({ channel: "msedge", headless: true })
try {
  const page = await browser.newPage({ offline: true, viewport: { width: 1280, height: 860 } })
  page.setDefaultTimeout(5000)
  const errors = []
  page.on("pageerror", (e) => errors.push(e.message))
  page.on("request", (req) => {
    if (/^https?:/.test(req.url())) errors.push(req.url())
  })

  await page.goto(pathToFileURL("src-tauri/target/m331-refine.html").href)

  const clickBtn = (name) => page.getByRole("button", { name, exact: true }).click()
  const checkCount = async (n) => page.locator(".ref-head").getByText("已选 " + n + " /").waitFor()
  const pairImages = () =>
    page.locator(".ref-pair img").evaluateAll(async (imgs) => {
      await Promise.all(imgs.map((img) => img.decode()))
      return imgs.map((img) => img.src)
    })

  // 1. 启动页覆盖度检查
  const covSummary = page.locator(".ref-coverage summary")
  await covSummary.waitFor()
  const covText = await covSummary.innerText()
  assert.match(covText, /满足稳健发现门槛/)
  const reachableMatch = covText.match(/(\d+)\s*个满足稳健发现门槛/)
  assert(reachableMatch && Number(reachableMatch[1]) >= 4, `达标目标应至少 4 个，实际：${covText}`)
  await covSummary.click()
  const covRows = await page.locator(".ref-coverage tbody tr").count()
  assert(covRows >= 4, `覆盖明细行数应 >= 4，实际：${covRows}`)

  // 2. 用例 A：「只是相对更好（不收藏）」全 10 题分层验证
  await clickBtn("开始校准")
  await checkCount(0)
  const firstPairA = await pairImages()
  assert.equal(firstPairA.length, 2)

  for (let i = 0; i < 10; i++) {
    if (i % 3 === 0) {
      await page.keyboard.press("1")
    } else if (i % 3 === 1) {
      await page.keyboard.press("2")
    } else {
      await page.locator(".ref-only").nth(i % 2).click()
    }
    if (i < 9) await checkCount(i + 1)
  }

  await page.locator(".ref-results").waitFor()
  const resTextA = await page.locator(".ref-results").innerText()
  assert.match(resTextA, /明确二选一 0 组.*仅相对更好 10 组/)
  assert.equal(await page.locator(".ref-results article").count(), 0)
  await page.locator(".ref-none").waitFor()
  await page.locator(".ref-relative").waitFor()
  assert.match(await page.locator(".ref-relative").innerText(), /相对排序记录 · 未转为偏好/)
  assert((await page.locator(".ref-relative > div").count()) >= 1)

  await page.locator(".ref-results").getByText("我的品味", { exact: true }).click()
  await page.locator(".portfolio").waitFor()
  assert.equal(await page.locator(".ref-log").count(), 0)

  // 3. 用例 B：刷新续答、撤销（含 left_only）、b/n/s、窄屏响应式
  await clickBtn("偏好校准")
  await page.getByPlaceholder("可留空，不限项目").fill("画册")
  await clickBtn("开始校准")
  await checkCount(0)
  const firstPairB = await pairImages()

  await page.keyboard.press("1")
  await checkCount(1)
  await page.keyboard.press("z")
  await checkCount(0)
  assert.deepEqual(await pairImages(), firstPairB)

  await page.keyboard.press("ArrowLeft")
  await checkCount(1)
  const secondPairB = await pairImages()

  await page.reload()
  await page.getByText(/继续校准/).click()
  await checkCount(1)
  assert.deepEqual(await pairImages(), secondPairB)
  await page.keyboard.press("z")
  await checkCount(0)
  assert.deepEqual(await pairImages(), firstPairB)

  for (const width of [1024, 840, 390]) {
    await page.setViewportSize({ width, height: 760 })
    assert(await page.evaluate(() => document.body.scrollWidth <= innerWidth), `窄屏超宽：${width}`)
  }
  await page.setViewportSize({ width: 1280, height: 860 })

  for (const [i, key] of ["b", "n", "s"].entries()) {
    await page.keyboard.press(key)
    await checkCount(i + 1)
  }
  await clickBtn("提前结束")
  await page.locator(".ref-results").waitFor()
  assert.match(await page.locator(".ref-results").innerText(), /明确二选一 0 组.*都喜欢 1 组.*都不喜欢 1 组.*跳过 1 组/)
  assert.equal(await page.locator(".ref-results article").count(), 0)

  // 4. 用例 C：10 题一致偏好作答产出可确认发现，并验证确认入档与撤销
  await clickBtn("返回校准记录")
  await page.getByPlaceholder("可留空，不限项目").fill("展览")
  await clickBtn("开始校准")
  await checkCount(0)

  for (let i = 0; i < 10; i++) {
    const current = await page.evaluate(() => {
      const rounds = JSON.parse(localStorage.getItem("tasteos:m331:curated:v1:rounds") ?? "[]")
      return rounds[0]?.current ?? null
    })
    if (!current) break
    const key = current.left.tag < current.right.tag ? "ArrowLeft" : "ArrowRight"
    await page.keyboard.press(key)
  }

  await page.locator(".ref-results").waitFor()
  const findingCount = await page.locator(".ref-results article").count()
  assert(findingCount >= 1, `10 题一致偏好后应至少产出 1 条可确认发现，实际：${findingCount}`)
  const titles = await page.locator(".ref-results article h2").allInnerTexts()

  await page.locator(".ref-results article").first().getByRole("button", { name: "确认这项取舍" }).click()
  await page.locator(".ref-results").getByText("我的品味", { exact: true }).click()
  await page.locator(".ref-log").waitFor()
  assert((await page.locator(".ref-log button").count()) >= 1)

  await page.locator(".ref-log button").first().click()
  await page.locator(".ref-results article").first().getByRole("button", { name: "撤销确认" }).click()
  await page.locator(".ref-results").getByText("我的品味", { exact: true }).click()
  await page.locator(".portfolio").waitFor()
  assert.equal(await page.locator(".ref-log").count(), 0)

  assert.deepEqual(errors, [])
  console.log(
    `M3.3.1 高质量离线校准验证通过（达标目标：${reachableMatch[1]}；用例 C 发现 ${findingCount} 条：${titles.join(" / ")}）`,
  )
} finally {
  await browser.close()
}
