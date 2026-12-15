import { chromium } from "playwright-core"
import { pathToFileURL } from "node:url"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import assert from "node:assert/strict"

const browser=await chromium.launch({channel:"msedge",headless:true})
try{
  const page=await browser.newPage({viewport:{width:1280,height:860},offline:true})
  const errors=[]
  page.setDefaultTimeout(5000)
  page.on("pageerror",e=>errors.push(e.message))
  page.on("request",req=>{if(/^https?:/.test(req.url()))errors.push(req.url())})
  await page.goto(pathToFileURL("src-tauri/target/m25-review.html").href)
  const button=name=>page.getByRole("button",{name,exact:true})
  const click=name=>button(name).click()
  await page.getByText("观察 B").waitFor()
  assert.doesNotMatch(await page.locator("body").innerText(),/deepseek|qwen/i)
  await page.locator(".compare img").evaluate(img=>img.decode())
  if(process.env.TASTEOS_SHOTS)await page.screenshot({path:join(process.env.TASTEOS_SHOTS,"m25-real.png")})
  await page.getByLabel("图像依据").first().selectOption("有依据")
  await page.getByLabel("我的判断").first().selectOption("确认")
  await click("保存评测 A")
  await button("已保存 A").waitFor()
  await page.reload()
  await page.getByText("已评 1 / 60").waitFor()
  await click("揭示模型")
  assert.match(await page.locator(".compare").innerText(),/deepseek-flash/)
  assert.match(await page.locator(".compare").innerText(),/qwen3.5:9b/)
  for(let i=1;i<30;i++){
    await click("下一张评测")
    assert.doesNotMatch(await page.locator(".compare").innerText(),/deepseek|qwen/i)
    await page.locator(".compare img").evaluate(img=>img.decode())
    assert.equal(await page.locator(".rating").count(),2)
  }
  assert(await button("下一张评测").isDisabled())
  await click("查看统计与历史")
  assert.equal(await page.locator(".report section").count(),62)
  const download=page.waitForEvent("download")
  await click("导出评分")
  const data=JSON.parse(readFileSync(await (await download).path(),"utf8"))
  assert.equal(data.length,1)
  assert.equal(data[0].sample,"photo-astronaut.png")
  assert.equal(data[0].review.verdict,"确认")
  assert.deepEqual(errors,[])
  console.log("离线页面 30 组对比、匿名、揭示、保存恢复及导出通过，无网络请求")
} finally {await browser.close()}
