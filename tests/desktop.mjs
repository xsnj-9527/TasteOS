import { chromium } from "playwright-core"
import assert from "node:assert/strict"
import { spawn, execFileSync } from "node:child_process"
import { readFileSync, mkdtempSync } from "node:fs"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { setTimeout as wait } from "node:timers/promises"
import { createServer } from "node:net"
import { once } from "node:events"
import { DatabaseSync } from "node:sqlite"
import { checkPersonal } from "./personal.mjs"
import { checkNine } from "./m31-desktop.mjs"
import { checkM4 } from "./m4-desktop.mjs"

const nine=process.argv.includes("--m31")
const m4=process.argv.includes("--m4")
const personal = nine || m4 || process.argv.includes("--personal")

const file = "src-tauri/target/debug/tasteos.exe"
assert(readFileSync(file).includes("studio.tasteos.test"), "仅可使用测试包")
const dir = mkdtempSync(join(tmpdir(),"tasteos-"))
const output = join(dir,"DESIGN.md")
const errors = []
let app, page, browser
const button = name => page.getByRole("button",{name,exact:true})
const click = name => button(name).click()
const editor = () => page.getByLabel("Markdown 简报")
const draft = () => editor().inputValue()
const visible = text => page.getByText(text,{exact:true}).first().waitFor()
const flush = async () => {
  await page.locator(".saving").waitFor({state:"hidden"})
  assert.equal(await page.locator("[role=alert]").count(),0)
}

async function start() {
  const local = createServer().listen(0,"127.0.0.1")
  await once(local,"listening")
  const port = local.address().port
  local.close()
  app = spawn(file,[],{windowsHide:true, stdio:"inherit",env:{...process.env,
    WEBVIEW2_USER_DATA_FOLDER:join(dir,"webview"),
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:"--remote-debugging-port="+port}})
  for(let i=0;i<100 && !browser;i++){
    if(app.exitCode!==null) throw Error("应用提前退出 "+app.exitCode)
    try { browser = await chromium.connectOverCDP("http://127.0.0.1:"+port,{timeout:2000}) }
    catch { await wait(150) }
  }
  assert(browser,"WebView2 未连接")
  const context = browser.contexts()[0]
  page = context.pages()[0] ?? await context.waitForEvent("page")
  page.setDefaultTimeout(7500)
  page.on("pageerror",e=>errors.push(e.message))
  page.on("console",m=>{if(["error","warning"].includes(m.type())) errors.push(m.text())})
  await page.waitForURL(/tauri\.localhost/)
  await page.locator("main button").first().waitFor()
  if (personal) {
    if (!await page.locator(".personal").count()) await click("我的收藏")
    await page.locator(".personal button").first().waitFor()
  } else {
    if (await page.locator(".personal").count()) await click("示例体验")
    await page.locator("main:not(.personal) button").first().waitFor()
  }
  assert.equal(await page.title(),"TasteOS")
  console.log(page.url(), await page.evaluate(()=>[innerWidth,innerHeight]))
}

async function stop(){
  if(browser) await browser.close()
  browser = undefined
  if(app && app.exitCode === null){
    const ended = once(app,"exit")
    app.kill()
    await ended
  }
}

function requestClose() {
  execFileSync("powershell.exe",["-NoProfile","-Command","(Get-Process -Id "+app.pid+").CloseMainWindow()"],
    {windowsHide:true})
}

async function closeWindow() {
  const ended = once(app,"exit")
  requestClose()
  const [code] = await Promise.race([ended,wait(8000,null,{ref:false}).then(()=>{throw Error("窗口未正常关闭")})])
  assert.equal(code,0)
  await stop()
}

async function clear() {
  await click("示例档案")
  await click("清空示例")
  await click("确认清空")
  await visible("体验示例收藏")
  await flush()
}

async function dialog(path, action="保存 DESIGN.md") {
  await click(action)
  execFileSync("powershell.exe", ["-NoProfile","-STA","-File","tests/dialog.ps1", String(app.pid), ...(path?[path]:[])],
    {windowsHide:true, timeout:18000,stdio:"inherit"})
}

async function checkDemo(){
  await start()
  if(await button("示例档案").count()) await clear()
  await click("体验示例收藏")
  await visible("确认偏好")
  await page.locator("img").evaluateAll(images=>Promise.all(images.map(image=>image.decode())))
  assert.equal(await page.locator(".gallery img").count(),3)
  await page.locator(".print").first().click()
  await page.keyboard.press("ArrowRight")
  await page.getByRole("dialog").getByText("午后拱门").waitFor()
  await page.keyboard.press("Escape")
  await click("确认偏好")
  await click("部分正确")
  await page.getByLabel("规则造型").uncheck()
  const note = "海报更喜欢有机曲线"
  await page.getByPlaceholder(/例如/).fill(note)
  await click("保存偏好")
  await click("进入创作室")
  await page.getByLabel("项目目标").fill("个人电影观后感网站")
  const generated = await draft()
  assert.match(generated,/海报更喜欢有机曲线/)
  assert.match(generated,/跨媒介推断/)
  assert.doesNotMatch(generated,/规则造型/)
  await page.getByLabel("引用已确认偏好").uncheck()
  assert.doesNotMatch(await draft(),/纸张质感/)
  await page.getByLabel("引用已确认偏好").check()
  const text = generated+"\n手动修改"
  await editor().fill(text)
  await flush()
  console.log("图片、偏好纠正、简报联动通过")
  await click("复制 Markdown")
  await visible("已复制 Markdown")
  assert.equal(execFileSync("powershell.exe",["-NoProfile","-Command",
    "[Console]::OutputEncoding=[Text.Encoding]::UTF8; [Console]::Write((Get-Clipboard -Raw))"],
    {windowsHide:true,encoding:"utf8"}).replaceAll("\r\n","\n").replace(/^\uFEFF/,""),text)
  console.log("系统剪贴板内容一致")
  await dialog()
  await visible("已取消保存，草稿已保留")
  assert.equal(await draft(),text)
  await dialog(join(dir,"wrong.txt"))
  await page.getByText(/保存失败，草稿已保留/).waitFor()
  assert.equal(await draft(),text)
  console.log("错误扩展名被拒绝，编辑内容保留")
  await dialog(output)
  await visible("已导出简报")
  assert.equal(readFileSync(output,"utf8"),text)
  console.log("取消、另存和文件逐字比对通过", output)
  await page.getByLabel("当前项目").selectOption("1")
  assert.match(await draft(),/夏日放映会海报/)
  await flush()
  // 仅锁定测试库，验证本地写入失败时可以保留草稿并重试。
  const db = new DatabaseSync(join(process.env.LOCALAPPDATA,"studio.tasteos.test","demo","sample-v1.sqlite3"),{open:true})
  try {
    db.exec("BEGIN IMMEDIATE")
    await editor().fill("锁定期间的编辑")
    await page.getByText(/本地保存失败/).waitFor({timeout:12000})
    requestClose()
    await click("继续编辑")
    assert.equal(await draft(),"锁定期间的编辑")
  } finally { db.close() }
  await click("重试")
  await flush()
  console.log("数据库写入失败时阻止关闭，重试通过")
  await editor().fill("关闭前最后一次编辑")
  await closeWindow()
  await start()
  await click("创作室")
  assert.equal(await page.getByLabel("当前项目").inputValue(),"1")
  assert.equal(await draft(),"关闭前最后一次编辑")
  await page.getByLabel("当前项目").selectOption("0")
  assert.equal(await draft(),text)
  await click("我的品味")
  await visible("喜欢纸张质感，"+note)
  await click("修改偏好")
  await click("很准确")
  await click("保存偏好")
  await click("创作室")
  assert(await button("保存 DESIGN.md").isDisabled())
  await click("重新生成")
  await click("覆盖并生成")
  assert.match(await draft(),/喜欢规则造型/)
  await click("我的品味")
  await click("撤销上次确认")
  await visible("喜欢纸张质感，"+note)
  await click("撤销上次确认")
  await click("创作室")
  assert.doesNotMatch(await draft(),/规则造型|纸张质感|海报更喜欢有机曲线/)
  await clear()
  await closeWindow()
  await start()
  await visible("体验示例收藏")
  assert.equal(readFileSync(output,"utf8"),text)
  assert.deepEqual(errors,[])
  console.log("切换项目、重启、修改、撤销、清空与再次重启通过")
}

try {
  if (personal) {
    await start()
    const check=nine ? checkNine : m4 ? checkM4 : checkPersonal
    await check({dir, dialog, page, click, visible, restart:async()=>{await closeWindow();await start();return page}})
    assert.deepEqual(errors,[])
  } else await checkDemo()
} catch(e) {
  if(page && !page.isClosed()) console.error((await page.locator("body").innerText()).slice(0,600))
  console.error(errors)
  throw e
} finally { await stop() }
