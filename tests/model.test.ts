import test from "node:test"
import assert from "node:assert/strict"
import { answers, initialDemo, generate, confirmTaste, parseDemo, preview } from "../src/model.ts"

const [web, poster] = initialDemo().projects
const note = "海报更喜欢有机曲线"
const partial = confirmTaste(answers[1], true, false, note)

test("部分正确只引用保留的维度，网页建议标注推断", () => {
  const text = generate(web, partial)
  assert.match(text, /喜欢纸张质感/)
  assert.ok(text.includes(note))
  assert.match(text, /跨媒介推断/)
  assert.doesNotMatch(text, /规则|几何|\.jpg|file:|[A-Z]:\\/)
  assert.match(text, /sample-print-v1/)
  assert.match(generate(poster, partial), /海报应用建议/)
})

test("替换选择、拒绝、取消引用与撤销不会泄漏旧偏好", () => {
  const shape = confirmTaste(answers[1], false, true, "")
  assert.match(generate(web, shape), /规则造型/)
  assert.doesNotMatch(generate(web, shape), /纸张|纸纹|曲线/)
  assert.doesNotMatch(generate(web, confirmTaste(answers[2], true, true, "")), /纸张|规则造型/)
  assert.equal(generate({...web, include: false}, partial), generate(web))
  const history = [partial, shape]
  history.pop()
  assert.equal(generate(web, history.at(-1)), generate(web, partial))
  history.pop()
  assert.doesNotMatch(generate(web, history.at(-1)), /纸张|规则造型|有机曲线/)
})

test("自由补充不改变语义或自动变成肯定建议", () => {
  const text = generate(web, confirmTaste(answers[2],true,true,"海报不喜欢有机曲线"))
  assert.match(text, /海报不喜欢有机曲线/)
  assert.doesNotMatch(text, /试用有机曲线/)
})

test("重开项目保留编辑，来源过期时隔离旧稿", () => {
  const demo = initialDemo()
  demo.history.push(partial)
  demo.projects[0].edit = {source: generate(web,partial), text:"手写内容"}
  demo.active = 1
  const restored = parseDemo(JSON.stringify(demo))
  assert.equal(restored.active, 1)
  assert.equal(preview(restored.projects[1], partial).text, generate(poster,partial))
  const edited = restored.projects[0]
  assert.equal(preview(edited, partial).text, "手写内容")
  assert.equal(preview(edited, partial).stale, false)
  assert.equal(preview(edited).stale, true)
  assert.equal(preview({...edited, title:"其他项目"}, partial).stale, true)
  assert.throws(() => parseDemo('{"version":2}'))
})
