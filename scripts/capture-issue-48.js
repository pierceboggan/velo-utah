import {mkdir} from 'node:fs/promises'
import {build,preview} from 'vite'
import {chromium,expect} from '@playwright/test'

// Usage: node scripts/capture-issue-48.js before|after
const phase = process.argv[2] ?? 'after'
const output = 'docs/progress/48'
const baseURL = 'http://127.0.0.1:4174'
const presets = ['dawn','golden','midday','dusk']
const errors = [], external = []
await mkdir(output,{recursive:true})
await build()
const server = await preview({preview:{host:'127.0.0.1',port:4174,strictPort:true}})
let browser
try {
  browser = await chromium.launch({args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']})
  for (const [name,viewport] of [['desktop',{width:1440,height:900}],['mobile',{width:390,height:844}]]) {
    const page = await browser.newPage({viewport})
    page.on('pageerror',e => errors.push(e.message))
    page.on('request',r => { if (new URL(r.url()).origin !== baseURL && !r.url().startsWith('data:') && !r.url().startsWith('blob:')) external.push(r.url()) })
    await page.goto(`${baseURL}/?test=1`)
    await expect(page.locator('#grade')).toHaveText(/-?\d+\.\d%/)
    for (const preset of presets) {
      await page.evaluate(v => { const s = document.getElementById('lighting'); s.value = v; s.onchange() },preset)
      for (const [view,look] of [['ride',null],['sun',{sun:true,pitch:-.2}],['sky',{yaw:0,pitch:.55}]]) {
        await page.evaluate(l => window.__veloTest.skyLook(l),look)
        await page.waitForTimeout(1500)
        await page.screenshot({path:`${output}/${phase}-${preset}-${view}-${name}.jpg`,timeout:120000})
      }
      await page.evaluate(() => window.__veloTest.skyLook(null))
    }
    // frame cost of the full post chain in software rendering
    const ms = await page.evaluate(() => new Promise(done => {
      const t = []; let last = performance.now()
      const tick = () => { const n = performance.now(); t.push(n-last); last = n; t.length < 20 ? requestAnimationFrame(tick) : done(t.slice(2).sort((a,b) => a-b)[8]) }
      requestAnimationFrame(tick)
    }))
    console.log(`${phase} ${name} median frame interval (SwiftShader software GL): ${ms.toFixed(0)} ms`)
    await page.close()
  }
  if (external.length) throw Error(`External requests: ${external.join(', ')}`)
  if (errors.length) throw Error(`Browser errors: ${errors.join('; ')}`)
} finally {
  await browser?.close()
  await new Promise(r => server.httpServer.close(r))
}
