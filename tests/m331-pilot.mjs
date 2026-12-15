import { chromium } from "playwright-core"
import { readFileSync } from "node:fs"
import { pathToFileURL } from "node:url"
import assert from "node:assert/strict"

const browser = await chromium.launch({ channel: "msedge", headless: true })
try {
  const page = await browser.newPage({ offline: true, viewport: { width: 1280, height: 860 } })
  page.setDefaultTimeout(5000)
  const errors = []
  page.on("pageerror", (e) => errors.push(e.message))
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(msg.text())
  })
  page.on("request", (req) => {
    if (/^https?:/.test(req.url())) errors.push(req.url())
  })

  await page.goto(pathToFileURL("src-tauri/target/m331-pilot-gallery.html").href)
  assert.equal(await page.locator(".pilot-group").count(), 8)

  const decoded = await page.locator(".pilot-frame img").evaluateAll(async (imgs) => {
    await Promise.all(imgs.map((img) => img.decode()))
    return imgs.map((img) => ({ complete: img.complete, w: img.naturalWidth, h: img.naturalHeight }))
  })
  assert.equal(decoded.length, 16)
  for (const img of decoded) {
    assert(img.complete && img.w >= 512 && img.h >= 512, `图片未达到高清解码要求：${JSON.stringify(img)}`)
  }

  for (const cat of ["平面海报 (2)", "网页设计 (2)", "品牌包装 (2)", "摄影 (2)"]) {
    await page.getByRole("button", { name: cat, exact: true }).click()
    assert.equal(await page.locator(".pilot-group").count(), 2)
  }
  await page.getByRole("button", { name: "全部 (8)", exact: true }).click()
  assert.equal(await page.locator(".pilot-group").count(), 8)

  await page.getByRole("button", { name: "放大查看 p1-a 直边几何" }).click()
  await page.locator(".pilot-lightbox").waitFor()
  assert.match(await page.locator(".pilot-lightbar").innerText(), /P1-A · 直边几何/)
  await page.keyboard.press("ArrowRight")
  assert.match(await page.locator(".pilot-lightbar").innerText(), /P1-B · 有机曲线/)
  await page.keyboard.press("Escape")
  assert.equal(await page.locator(".pilot-lightbox").count(), 0)

  await page.getByRole("button", { name: "放大查看 b1-a 衬线体" }).click()
  await page.locator(".pilot-lightbox").waitFor()
  assert.match(await page.locator(".pilot-lightbar").innerText(), /B1-A · 衬线体/)
  await page.keyboard.press("ArrowRight")
  assert.match(await page.locator(".pilot-lightbar").innerText(), /B1-B · 无衬线体/)
  await page.keyboard.press("Escape")

  const p1 = page.locator('[data-group="p1"]')
  await p1.getByRole("button", { name: "通过", exact: true }).click()
  await p1.getByLabel("非目标变量跑偏").check()
  await p1.getByLabel("p1 验收备注").fill("曲线与直边对照清晰，完成度相当")
  await page.reload()
  assert.equal(
    await page.locator('[data-group="p1"]').getByRole("button", { name: "通过", exact: true }).getAttribute("aria-pressed"),
    "true",
  )
  assert.equal(await page.locator('[data-group="p1"]').getByLabel("非目标变量跑偏").isChecked(), true)
  assert.equal(
    await page.locator('[data-group="p1"]').getByLabel("p1 验收备注").inputValue(),
    "曲线与直边对照清晰，完成度相当",
  )

  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: /导出验收 JSON/ }).click(),
  ])
  const exported = JSON.parse(readFileSync(await download.path(), "utf8"))
  assert.equal(exported.version, "m331-pilot-v1")
  assert.equal(exported.summary.pass, 1)
  assert.equal(exported.groups.find((g) => g.id === "p1").note, "曲线与直边对照清晰，完成度相当")

  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 860 })
    assert(await page.evaluate(() => document.body.scrollWidth <= innerWidth), `窄屏横向溢出：${width}`)
  }

  assert.deepEqual(errors, [])
  console.log("M3.3.1 离线精品画廊：零网络请求、16张高清解码、筛选、灯箱切换、刷新恢复、导出 JSON、响应式均通过")
} finally {
  await browser.close()
}
