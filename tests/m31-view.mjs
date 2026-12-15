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
  await page.goto(pathToFileURL("src-tauri/target/m31-gallery.html").href)
  const click=name=>page.getByRole("button",{name,exact:true}).click()
  const sample=page.getByLabel("测试作品")
  await page.getByAltText("poster-6.png").evaluate(img=>img.decode())
  if(process.env.TASTEOS_SHOTS)await page.screenshot({path:join(process.env.TASTEOS_SHOTS,"m31-offline.png")})
  await page.getByLabel("主轮廓").selectOption("无法判断")
  await page.getByLabel("核实备注").fill("离线测试")
  await page.reload()
  assert.equal(await page.getByLabel("主轮廓").inputValue(),"无法判断")
  const download=page.waitForEvent("download")
  await click("导出修订版核实记录")
  const records=JSON.parse(readFileSync(await (await download).path(),"utf8"))
  assert.equal(records.length,30)
  assert.deepEqual(records.filter(r=>r.review.note).map(r=>r.sample),["poster-6.png"])
  for(const [version,count] of [["M3.1 修订版",28],["M3.1 首轮",26],["M2.5 四维",30]]){
    await click(version)
    let ok=0
    for(const [i,r] of records.entries()){
      await sample.selectOption(String(i))
      await page.getByAltText(r.sample).evaluate(img=>img.decode())
      if(await page.getByRole("alert").count()){
        assert.equal(await page.locator(".reading,.legacy-reading,fieldset").count(),0)
        continue
      }
      ok++
      if(count===30)await page.locator(".legacy-reading").waitFor()
      else{
        await click("查看九维依据")
        assert.equal(await page.locator(".finding").count(),9)
      }
    }
    assert.equal(ok,count)
  }
  await click("M3.1 修订版")
  await click("下一张 →")
  assert.equal(await sample.inputValue(),"0")
  await page.setViewportSize({width:390,height:850})
  assert(await page.evaluate(()=>document.body.scrollWidth<=innerWidth))
  assert.deepEqual(errors,[])
  console.log("三版 90 条记录、失败隔离、核实记录重载与导出、窄屏通过，无网络请求")
}finally{await browser.close()}
