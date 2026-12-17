import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { redirectRequest, assertSafeOutputDir, filterCandidates, parseImageDimensions } from "../tools/fetch-open-corpus.mjs"

test("assertSafeOutputDir 拒绝仓库内部目录并放行外部独立目录", () => {
  const repo = "C:\\workspace\\TasteOS"
  assert.throws(() => assertSafeOutputDir("C:\\workspace\\TasteOS\\assets\\calibration", repo), /四库隔离/)
  assert.throws(() => assertSafeOutputDir("c:\\workspace\\tasteos\\tests\\fixtures", repo), /四库隔离/)
  assert.throws(() => assertSafeOutputDir(repo, repo), /四库隔离/)
  assert.equal(
    assertSafeOutputDir("C:\\TasteOS_Materials\\staging", repo),
    "C:\\TasteOS_Materials\\staging",
  )
})

test("filterCandidates 过滤低清图、限制单创作者并按 ID/URL 去重", () => {
  const list = [
    { sourceId: "a1", url: "https://ex/1.jpg", creator: "Alice", width: 600, height: 900 },
    { sourceId: "a2", url: "https://ex/2.jpg", creator: "Alice", width: 1000, height: 1200 },
    { sourceId: "a3", url: "https://ex/3.jpg", creator: "Alice", width: 1000, height: 1200 },
    { sourceId: "a4", url: "https://ex/4.jpg", creator: "Alice", width: 1000, height: 1200 },
    { sourceId: "a5", url: "https://ex/5.jpg", creator: "Alice", width: 1000, height: 1200 },
    { sourceId: "a2", url: "https://ex/5b.jpg", creator: "Bob", width: 1000, height: 1200 },
    { sourceId: "b1", url: "https://ex/2.jpg", creator: "Bob", width: 1000, height: 1200 },
    { sourceId: "b2", url: "https://ex/6.jpg", creator: "Bob", width: 1200, height: 900 },
  ]
  const out = filterCandidates(list, { minEdge: 800, maxPerCreator: 2, limit: 10 })
  assert.deepEqual(
    out.map((x) => x.sourceId),
    ["a2", "a3", "b2"],
  )
})

test("parseImageDimensions 准确解析 PNG 与 JPEG 文件头尺寸", () => {
  const jpg = readFileSync("public/art/poppy.jpg")
  const jpgDims = parseImageDimensions(jpg)
  assert.ok(jpgDims && jpgDims.ext === "jpg" && jpgDims.width > 100 && jpgDims.height > 100)

  const png = readFileSync("tests/fixtures/m25/poster-1.png")
  const pngDims = parseImageDimensions(png)
  assert.ok(pngDims && pngDims.ext === "png" && pngDims.width > 100 && pngDims.height > 100)

  assert.equal(parseImageDimensions(Buffer.from("invalid")), null)
})

test("素材接口跨域跳转不转发凭据，拒绝降级到明文", () => {
  const url = "https://example.org/images"
  const headers = {Authorization:"test"}
  assert.deepEqual(redirectRequest(url,"/v2",headers).headers,headers)
  assert.deepEqual(redirectRequest(url,"https://cdn.example.org/",headers).headers,{})
  assert.throws(() => redirectRequest(url,"http://example.org",headers))
})
