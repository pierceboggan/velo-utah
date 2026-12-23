import {mkdtemp,mkdir,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {build,preview} from 'vite'
import {chromium,expect} from '@playwright/test'

// Records a sweep through the lighting presets, framing the sky and the sun.
const output = 'docs/progress/48'
const baseURL = 'http://127.0.0.1:4174'
await mkdir(output,{recursive:true})
await build()
const server = await preview({preview:{host:'127.0.0.1',port:4174,strictPort:true}})
const dir = await mkdtemp(join(tmpdir(),'velo-48-'))
let browser
try {
  browser = await chromium.launch({args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']})
  const context = await browser.newContext({viewport:{width:960,height:540},deviceScaleFactor:.5,recordVideo:{dir,size:{width:960,height:540}}})
  const page = await context.newPage()
  const video = page.video(), errors = [], external = []
  page.on('pageerror',e => errors.push(e.message))
  page.on('request',r => { if (new URL(r.url()).origin !== baseURL && !/^(data|blob):/.test(r.url())) external.push(r.url()) })
  await page.goto(`${baseURL}/?test=1`)
  await expect(page.locator('#grade')).toHaveText(/-?\d+\.\d%/)
  for (const preset of ['clear','midday','golden','dawn','dusk']) {
    await page.evaluate(v => { const s = document.getElementById('lighting'); s.value = v; s.onchange() },preset)
    for (const look of [null,{sun:true,pitch:-.2},{yaw:0,pitch:.55}]) {
      await page.evaluate(l => window.__veloTest.skyLook(l),look)
      await page.screenshot({timeout:120000})
      await page.waitForTimeout(1200)
    }
  }
  await context.close()
  await video.saveAs(`${output}/demo.webm`)
  if (external.length) throw Error(`External requests: ${external.join(', ')}`)
  if (errors.length) throw Error(`Browser errors: ${errors.join('; ')}`)
} finally {
  await browser?.close()
  await new Promise(r => server.httpServer.close(r))
  await rm(dir,{recursive:true,force:true})
}
