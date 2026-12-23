import {mkdtemp,mkdir,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {build,preview} from 'vite'
import {chromium,expect} from '@playwright/test'

// Usage: node scripts/capture-issue-50.js [before|after]
const phase = process.argv[2] === 'before' ? 'before' : 'after'
const output = 'docs/progress/50'
const baseURL = 'http://127.0.0.1:4175'
const errors = []
let browser
await mkdir(output,{recursive:true})
await build()
const server = await preview({preview:{host:'127.0.0.1',port:4175,strictPort:true}})
const videoDir = await mkdtemp(join(tmpdir(),'velo-50-demo-'))
const launch = {args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']}

async function ready(page) {
  await page.goto(`${baseURL}/?test=1`)
  await expect(page.locator('#grade')).toHaveText(/-?\d+\.\d%/)
}
async function buildWorkout(page) {
  await page.locator('#builderName').fill('Threshold 3x20s')
  await page.locator('#blockType').selectOption('intervals')
  await page.locator('#blockFields input[data-key=repeat]').fill('3')
  await page.locator('#blockFields input[data-key=on]').fill('20')
  await page.locator('#blockFields input[data-key=onPower]').fill('105')
  await page.locator('#blockFields input[data-key=off]').fill('15')
  await page.locator('#blockFields input[data-key=offPower]').fill('50')
  await page.locator('#blockAdd').click()
  await page.locator('#builderSave').click()
}
try {
  browser = await chromium.launch(launch)
  for (const [name,viewport] of [['desktop',{width:1440,height:900}],['mobile',{width:390,height:844}]]) {
    const page = await browser.newPage({viewport})
    page.on('pageerror',error => errors.push(error.message))
    await ready(page)
    await page.locator('#workoutChoose').click()
    if (phase === 'before') {
      await page.waitForTimeout(500)
      await page.screenshot({path:`${output}/before-${name}.png`,timeout:120000})
    } else {
      await buildWorkout(page)
      await page.locator('#workouts').evaluate(el => el.scrollTo(0,0))
      await page.screenshot({path:`${output}/after-builder-${name}.png`,timeout:120000})
      await page.getByRole('button',{name:'Start Threshold 3x20s'}).click()
      await page.locator('#power').fill('230')
      await page.getByRole('button',{name:'Start ride',exact:true}).click()
      await expect(page.locator('#workoutActual')).toContainText('Actual')
      await page.waitForTimeout(1500)
      await page.screenshot({path:`${output}/after-${name}.png`,timeout:120000})
    }
    await page.close()
  }
  if (phase === 'after') {
    const context = await browser.newContext({viewport:{width:960,height:540},deviceScaleFactor:.5,
      recordVideo:{dir:videoDir,size:{width:960,height:540}}})
    const page = await context.newPage()
    const video = page.video(), external = []
    page.on('pageerror',error => errors.push(error.message))
    page.on('request',request => { if (new URL(request.url()).origin !== baseURL) external.push(request.url()) })
    await ready(page)
    await page.waitForTimeout(1500)
    await page.locator('#workoutChoose').click()
    await page.waitForTimeout(800)
    await buildWorkout(page)
    await page.waitForTimeout(800)
    await page.getByRole('button',{name:'Start Threshold 3x20s'}).click()
    await page.locator('#power').fill('230')
    await page.getByRole('button',{name:'Start ride',exact:true}).click()
    await page.waitForTimeout(12000)
    await page.locator('#power').fill('200')
    await page.waitForTimeout(6000)
    await context.close()
    await video.saveAs(`${output}/demo.webm`)
    if (external.length) throw Error(`Unexpected public requests: ${external.join(', ')}`)
  }
  if (errors.length) throw Error(`Browser errors: ${errors.join('; ')}`)
  console.log(`Saved ${phase} evidence under ${output}/`)
} finally {
  await browser?.close()
  await new Promise((resolve,reject) => server.httpServer.close(error => error ? reject(error) : resolve()))
  await rm(videoDir,{recursive:true,force:true})
}
