import {chromium} from "playwright-core"
import {pathToFileURL} from "node:url"
import assert from "node:assert/strict"

const browser=await chromium.launch({channel:"msedge",headless:true})
try{
  const page=await browser.newPage({viewport:{width:1280,height:860},offline:true})
  const errors=[]
  page.setDefaultTimeout(5000)
  page.on("pageerror",e=>errors.push(e.message))
  page.on("request",req=>{if(/^https?:/.test(req.url()))errors.push(req.url())})
  const click=name=>page.getByRole("button",{name,exact:true}).click()
  await page.goto(pathToFileURL("src-tauri/target/m32-taste.html").href)
  const topic=page.locator(".folio-leaf")
  await topic.waitFor()
  const topics=new Set()
  for(let i=0;i<9;i++){
    await page.locator(".folio-art img").evaluateAll(list=>Promise.all(list.map(i=>i.decode())))
    topics.add(await topic.getAttribute("data-topic"))
    if(i!==8)await click("下一条")
  }
  assert.equal(topics.size,9)
  await click("确认或修改")
  await page.getByLabel("我的偏好").fill("只用于室内")
  await page.getByLabel("只用于指定项目").check()
  assert(await page.getByRole("button",{name:"确认保存"}).isDisabled())
  await click("取消")
  await click("确认或修改")
  assert.notEqual(await page.getByLabel("我的偏好").inputValue(),"只用于室内")
  await click("确认保存")
  await page.getByText("已保存你的判断").waitFor()
  await page.reload()
  await page.getByRole("button",{name:"修改判断"}).waitFor()
  await click("撤销")
  await page.getByText("已撤销上次操作").waitFor()
  for(const width of [1024,760,390]){
    await page.setViewportSize({width,height:850})
    await page.locator(".folio-proof summary").click()
    assert(await page.evaluate(()=>document.body.scrollWidth<=innerWidth),"页面溢出 "+width)
    await page.locator(".folio-proof summary").click()
  }
  assert.deepEqual(errors,[])
  console.log("离线档案 9 条发现、项目校验、取消、确认、刷新撤销及不同宽度通过，无网络请求")
}finally{await browser.close()}
