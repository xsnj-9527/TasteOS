// 创建可重复的海报与网页对照样本，摄影素材来源见评测文档。
import { chromium } from "playwright-core"
import { readFileSync, mkdirSync } from "node:fs"
const out="tests/fixtures/m25"
mkdirSync(out,{recursive:true})
const browser=await chromium.launch({channel:"msedge",headless:true})
const page=await browser.newPage()
const palette=[["#fae3bf","#da421f","#152634"],["#f5f1da","#466346","#10251e"],["#14293c","#f0a032","#dee8f1"],["#f9c4b7","#5b3e69","#3c2943"],["#dedace","#204d94","#261d19"]]
const names=["Tide","Herbs","Orbit","Form","Cobalt"]
const photos=["rocket.jpg","grass.png","hubble_deep_field.jpg","brick.png","coffee.png"]
try {
 for(let i=0;i<10;i++){
  const n=i>>1, alt=i%2, [bg,accent,ink]=palette[n],name=names[n]
  const style='<style>*{box-sizing:border-box}body{margin:0;overflow:hidden;font-family:Arial;background:'+bg+';color:'+ink+'}header,footer{display:flex;justify-content:space-between;align-items:center}strong{font-size:26px}small{letter-spacing:.09em}</style>'
  await page.setViewportSize({width:600,height:768})
  const motif=Array.from({length:8},(_,k)=>'<i style="transform:rotate('+(k*(alt?24:45)+n*8)+'deg)"></i>').join("")
  await page.setContent(style+`<style>body{padding:32px}h1{font:normal 135px/.94 Georgia;letter-spacing:-8px;margin:10px 0}main{height:475px;position:relative}i{width:106px;height:210px;position:absolute;left:40%;top:6%;background:${accent};border-radius:${alt?"90% 10% 75% 25%":"0"};transform-origin:50% 100%}main:after{content:"";position:absolute;left:36%;top:39%;width:146px;height:146px;background:${ink};border-radius:50%}</style>
    <header>PRINT WORKSHOP <small>NO. 0${n+1} / SERIES</small></header><h1>${name}</h1><main>${motif}</main>
    <footer><strong>21 — 28.05</strong><small>STUDIO NORTH · FREE ENTRY</small></footer>`)
  await page.screenshot({path:out+"/poster-"+i+".png"})
  await page.setViewportSize({width:768,height:512})
  const data=readFileSync(out+"/photo-"+photos[n]).toString("base64")
  await page.setContent(style+`<style>body{padding:0 32px}header,footer{height:72px;border-bottom:1px solid}main{display:flex;flex-direction:${alt?"row-reverse":"row"};align-items:center;gap:28px;height:362px}img{width:51%;height:303px;object-fit:cover}h1{font:62px/1 Georgia;margin:18px 0}p{font:17px/1.6 Arial}button{background:${ink};color:${bg};border:0;padding:15px 22px}footer{border-top:1px solid}</style>
    <header><strong>Fieldwork</strong><small>ARTICLES　　 COLLECTIONS　　 ABOUT</small></header>
    <main><img src="data:image/${photos[n].endsWith("png")?"png":"jpeg"};base64,${data}"><section><small>ESSAYS / VOL. 0${n+1}</small><h1>${name}</h1><p>Notes on places, forms and the objects we live with.</p><button>Read the story　 →</button></section></main><footer>Latest stories <small>VIEW ALL</small></footer>`)
  await page.screenshot({path:out+"/web-"+i+".png"})
 }
} finally {await browser.close()}
