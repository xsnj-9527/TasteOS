import { chromium } from "playwright-core"
import {pathToFileURL} from "node:url"
import assert from "node:assert/strict"
const browser=await chromium.launch({channel:"msedge",headless:true})
try{
  const page=await browser.newPage({offline:true,viewport:{width:1280,height:860}})
  page.setDefaultTimeout(5000)
  const errors=[]
  page.on("pageerror",e=>errors.push(e.message))
  page.on("request",req=>{if(/^https?:/.test(req.url()))errors.push(req.url())})
  await page.goto(pathToFileURL("src-tauri/target/m33-refine.html").href)
  const click=name=>page.getByRole("button",{name,exact:true}).click()
  const check=async n=>page.locator(".ref-head").getByText("已选 "+n+" /").waitFor()
  await page.getByPlaceholder("可留空，不限项目").fill("图录")
  await click("开始校准")
  await check(0)
  const images=()=>page.locator(".ref-pair img").evaluateAll(async imgs=>{await Promise.all(imgs.map(i=>i.decode()));return imgs.map(i=>i.src.length)})
  const first=await images()
  assert.equal(first.length,2)
  await click("左图")
  await check(1)
  const second=await images()
  await page.reload()
  await page.getByText(/继续校准/).click()
  await check(1)
  assert.deepEqual(await images(),second)
  await page.keyboard.press("z")
  await check(0)
  assert.deepEqual(await images(),first)
  for(const [i,key] of ["ArrowRight","b","n","s"].entries()){
    await page.keyboard.press(key)
    await check(i+1)
  }
  await click("提前结束")
  assert.match(await page.locator(".ref-results").innerText(),/明确二选一 1 组.*都喜欢 1 组.*都不喜欢 1 组.*跳过 1 组/)
  assert.equal(await page.locator(".ref-results article").count(),0)
  await click("返回校准记录")
  await click("开始校准")
  for(const width of [1024,840,390]){
    await page.setViewportSize({width,height:760})
    assert(await page.evaluate(()=>document.body.scrollWidth<=innerWidth),"超宽 "+width)
  }
  for(let n=1;n<=10;n++){
    await click("跳过")
    await check(n)
    if(await page.locator(".ref-results").count())break
  }
  await page.locator(".ref-none").waitFor()
  await page.locator(".ref-results").getByText("我的品味",{exact:true}).click()
  await page.locator(".folio-leaf").waitFor()
  assert.equal(await page.locator(".ref-log").count(),0)
  assert.deepEqual(errors,[])
  console.log("M3.3 完全离线、项目和原题重载、键盘与按钮、提前结束、全部跳过、窄屏通过")
}finally{await browser.close()}
