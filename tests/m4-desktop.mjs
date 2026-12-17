import { createHash } from "node:crypto"
import { execFileSync } from "node:child_process"
import { readFileSync, writeFileSync } from "node:fs"
import { join, resolve } from "node:path"
import assert from "node:assert/strict"
import { DatabaseSync } from "node:sqlite"

const sha256 = (path) => createHash("sha256").update(readFileSync(path)).digest("hex")

function replay(rows) {
  const db = new DatabaseSync(join(process.env.LOCALAPPDATA, "studio.tasteos.test", "personal", "library.sqlite3"))
  try {
    const find = db.prepare("SELECT id,version FROM works WHERE hash=?")
    const set = db.prepare("UPDATE works SET vision=COALESCE(?,vision),vision_error=? WHERE id=?")
    const insert = db.prepare(
      `INSERT INTO observations(work_id,hash,sampler,provider,model,revision,prompt,schema_v,created,batch,position,ms,elapsed_ms,result,failure,usage)
       VALUES(?,?,?,'deepseek','deepseek-flash','',?,?,?,?,?,?,?,?,?,?)`,
    )
    db.exec("BEGIN")
    rows.forEach((r, index) => {
      const item = find.get(r.hash)
      assert(item && item.version === r.sampler)
      const output = r.result ? JSON.stringify(r.result) : null
      insert.run(
        item.id,
        r.hash,
        r.sampler,
        r.prompt,
        r.schema,
        r.usage?.created ?? null,
        "v" + r.schema,
        index + 1,
        r.ms,
        r.elapsedMs,
        output,
        r.error,
        JSON.stringify(r.usage),
      )
      set.run(output, r.error, item.id)
    })
    db.exec("COMMIT")
  } finally {
    db.close()
  }
}

export async function checkM4({ dir, dialog, page, click, visible, restart }) {
  const clearWorks = async () => {
    if (!(await page.locator(".piece").count())) return
    await page.getByLabel("全选").check()
    await click("移出收藏")
    await click("确认移出")
    await visible("体验示例收藏")
  }

  const rows = readFileSync("docs/m31-v4.jsonl", "utf8").trim().split(/\r?\n/).map(JSON.parse)
  await clearWorks()
  const paths = rows.map((r) => resolve("tests/fixtures/m25", r.sample))
  await page.evaluate(
    (items) =>
      window.__TAURI_INTERNALS__.invoke("plugin:event|emit", {
        event: "tauri://drag-drop",
        payload: { paths: items, position: { x: 300, y: 300 } },
      }),
    paths,
  )
  await page.getByText("导入完成", { exact: true }).waitFor({ timeout: 60000 })
  await click("收起进度")
  replay(rows)

  const db = new DatabaseSync(join(process.env.LOCALAPPDATA, "studio.tasteos.test", "personal", "library.sqlite3"))
  db.exec("DELETE FROM taste_events; DELETE FROM calibration; DELETE FROM style_cards; DELETE FROM studio_projects;")
  db.close()

  page = await restart()

  // 1. 建立真实已确认偏好 + 明确拒绝推断
  await click("我的品味")
  await page.locator('[data-topic="photo/composition/space"]').waitFor()
  await click("确认或修改")
  await click("确认保存")
  await visible("已保存你的判断")
  await page.locator(".folio-bar button").filter({ hasText: "待确认" }).first().click()
  await page.locator(".folio-index button").filter({ hasText: "局部强调色" }).click()
  await click("拒绝推断")
  await visible("已拒绝这项推断，未记为反感")

  // 2. 进入创作室 -> 风格卡库，验证只读导入、单样本 low、原图缺失与未知字段
  await click("创作室")
  await page.getByRole("button", { name: /^风格卡库/ }).click()

  const cosmosPath = resolve("tests/fixtures/m4/cosmos-poster-taste.md")
  const swissPath = resolve("tests/fixtures/m4/swiss-grid-editorial.md")
  const cosmosOrigHash = sha256(cosmosPath)

  await dialog(cosmosPath, "导入旧卡 (.md)")
  await page.locator('[data-card-id="cosmos-poster-taste"]').waitFor()
  const cosmosCardText = await page.locator('[data-card-id="cosmos-poster-taste"]').innerText()
  assert.match(cosmosCardText, /分析 22 \/ 共 24/)
  assert.match(cosmosCardText, /无本地原图/)
  assert.match(cosmosCardText, /保留 3 个未知字段/)

  await dialog(swissPath, "导入旧卡 (.md)")
  await page.locator('[data-card-id="swiss-grid-editorial"]').waitFor()
  const swissCardText = await page.locator('[data-card-id="swiss-grid-editorial"]').innerText()
  assert.match(swissCardText, /置信度 low/)
  assert.match(swissCardText, /单样本已限 low/)
  assert.match(swissCardText, /保留 1 个未知字段/)

  // 3. 重名差异预览拦截静默覆盖
  const modifiedMdPath = join(dir, "cosmos-modified.md")
  const modifiedRaw = readFileSync(cosmosPath, "utf8")
    .replace("title: Cosmos 丝网植物海报簇", "title: Cosmos 重名测试新版")
    .trimEnd() + "\n- 重名差异预览校验行\n"
  writeFileSync(modifiedMdPath, modifiedRaw, "utf8")

  await dialog(modifiedMdPath, "导入旧卡 (.md)")
  await page.getByRole("dialog", { name: "重名风格卡差异预览" }).waitFor()
  assert.match(await page.getByRole("dialog").innerText(), /Cosmos 重名测试新版/)
  await click("取消")
  assert.match(await page.locator('[data-card-id="cosmos-poster-taste"]').innerText(), /Cosmos 丝网植物海报簇/)

  await dialog(modifiedMdPath, "导入旧卡 (.md)")
  await page.getByRole("dialog", { name: "重名风格卡差异预览" }).waitFor()
  await click("确认覆盖原卡")
  await page.locator('[data-card-id="cosmos-poster-taste"]').getByText("Cosmos 重名测试新版").waitFor()

  // 4. 编辑、原子导出到独立副本并删除后重新导入，确认未知字段零丢失且原文件未改
  await page.locator('[data-card-id="cosmos-poster-taste"]').getByRole("button", { name: "查看 / 编辑" }).click()
  const modal = page.getByRole("dialog", { name: "编辑风格卡" })
  await modal.getByLabel("卡片标题").fill("Cosmos 丝网海报（导出往返复核）")
  await modal.locator("summary").click()
  assert.match(await modal.innerText(), /atlas_schema: taste-atlas\/v2/)

  const exportedCardPath = join(dir, "cosmos-exported.md")
  await dialog(exportedCardPath, "导出兼容 .md")
  await modal.getByRole("button", { name: "保存修改" }).click()
  await modal.waitFor({ state: "detached" })
  assert.equal(sha256(cosmosPath), cosmosOrigHash, "外部原文件绝对不能被修改")

  await page.getByRole("button", { name: /删除风格卡 Cosmos 丝网海报（导出往返复核）/ }).click()
  await click("确认删除")
  await page.locator('[data-card-id="cosmos-poster-taste"]').waitFor({ state: "detached" })

  await dialog(exportedCardPath, "导入旧卡 (.md)")
  await page.locator('[data-card-id="cosmos-poster-taste"]').waitFor()
  const reimportedText = await page.locator('[data-card-id="cosmos-poster-taste"]').innerText()
  assert.match(reimportedText, /Cosmos 丝网海报（导出往返复核）/)
  assert.match(reimportedText, /保留 3 个未知字段/)
  console.log("M4 旧卡导入、重名差异预览、编辑、导出及未知字段无损重导入通过")

  // 5. 切回设计简报：组合卡片、冲突裁决、跨媒介标记与应用程度切换
  await page.getByRole("button", { name: /回到设计简报/ }).click()
  const draft = () => page.getByLabel("创作简报 Markdown").inputValue()
  await page.getByLabel("项目目标").fill("个人电影观后感网站")

  const cardPicker = page.getByLabel("选用风格卡")
  await cardPicker.getByText("Cosmos 丝网海报（导出往返复核）").click()
  await cardPicker.getByText("瑞士国际主义网格单张样本").click()

  await page.locator('[data-conflict-id="contrast:shape/angular+organic"]').waitFor()
  const baseBrief = await draft()
  assert.match(baseBrief, /# 个人电影观后感网站/)
  assert.match(baseBrief, /跨媒介推断（待验证）/)
  assert.match(baseBrief, /cosmos-poster-taste/)
  assert.match(baseBrief, /无本地原图/)
  assert.doesNotMatch(baseBrief, /[A-Za-z]:\\|studio\.tasteos\.test|file:\/\//)
  assert.doesNotMatch(baseBrief, /喜欢[^。\n]*局部强调色/)

  await page.getByRole("button", { name: "鲜明", exact: true }).click()
  await page
    .locator('[data-conflict-id="contrast:shape/angular+organic"] input[type="radio"]')
    .nth(1)
    .check()
  const updatedBrief = await draft()
  assert.notEqual(updatedBrief, baseBrief)
  assert.match(updatedBrief, /鲜明/)
  assert.match(updatedBrief, /已裁决 · 项目覆盖/)

  // 6. 手动编辑、剪贴板、导出 DESIGN.md（取消、非法扩展名、成功）与重启恢复
  const editor = page.getByLabel("创作简报 Markdown")
  for (const sensitive of ["D:/private/photo.jpg", "sk-" + "x".repeat(24)]) {
    await editor.fill(updatedBrief + "\n" + sensitive)
    await page.getByText(/请移除以下内容/).waitFor()
    for (const name of ["复制 Markdown", "保存 DESIGN.md"]) {
      assert(await page.getByRole("button", {name, exact:true}).isDisabled())
    }
  }
  const editedBrief = updatedBrief + "\n- 人工终稿校对：保留电影截图卡片双栏间距。\n"
  await page.getByLabel("创作简报 Markdown").fill(editedBrief)

  if (process.env.TASTEOS_SHOTS) await page.screenshot({path:join(process.env.TASTEOS_SHOTS,"studio.png"),scale:"css"})
  await click("复制 Markdown")
  await visible("已复制 Markdown")
  const clipboard = execFileSync(
    "powershell.exe",
    ["-NoProfile", "-Command", "[Console]::OutputEncoding=[Text.Encoding]::UTF8; [Console]::Write((Get-Clipboard -Raw))"],
    { windowsHide: true, encoding: "utf8" },
  )
    .replaceAll("\r\n", "\n")
    .replace(/^\uFEFF/, "")
  assert.equal(clipboard, editedBrief)

  await dialog(undefined, "保存 DESIGN.md")
  await visible("已取消保存，草稿已保留")
  assert.equal(await draft(), editedBrief)

  await dialog(join(dir, "wrong.txt"), "保存 DESIGN.md")
  await page.getByText(/保存失败，草稿已保留/).waitFor()
  assert.equal(await draft(), editedBrief)

  const briefOut = join(dir, "DESIGN.md")
  await dialog(briefOut, "保存 DESIGN.md")
  await visible("已导出简报")
  assert.equal(readFileSync(briefOut, "utf8"), editedBrief)

  // 等待 SQLite 异步项目持久化完成
  await page.waitForTimeout(300)
  page = await restart()
  await click("创作室")
  assert.equal(await page.getByLabel("项目目标").inputValue(), "个人电影观后感网站")
  assert.equal(await draft(), editedBrief)
  assert.equal(await page.getByRole("button", { name: /风格卡库/ }).innerText(), "风格卡库 · 2")
  console.log("M4 创作简报、冲突裁决、隐私路径检查、导出与重启恢复通过")

  // 清理测试档案
  await click("我的收藏")
  await clearWorks()
  const cleanDb = new DatabaseSync(join(process.env.LOCALAPPDATA, "studio.tasteos.test", "personal", "library.sqlite3"))
  cleanDb.exec("DELETE FROM taste_events; DELETE FROM calibration; DELETE FROM style_cards; DELETE FROM studio_projects;")
  cleanDb.close()
}
