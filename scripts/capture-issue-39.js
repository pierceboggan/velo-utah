import {mkdtemp,mkdir,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {build,preview} from 'vite'
import {chromium,expect} from '@playwright/test'

const output = 'docs/progress/39'
const baseURL = 'http://127.0.0.1:4174'
const errors = []
let browser
await mkdir(output,{recursive:true})
await build()
const server = await preview({preview:{host:'127.0.0.1',port:4174,strictPort:true}})
const videoDir = await mkdtemp(join(tmpdir(),'velo-39-demo-'))
try {
  browser = await chromium.launch({args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']})
  for (const [name,viewport] of [
    ['desktop',{width:1440,height:900}],
    ['mobile',{width:390,height:844}]
  ]) {
    console.log(`Capturing ${name} HUD...`)
    const page = await browser.newPage({viewport})
    page.on('pageerror',error => errors.push(error.message))
    await page.goto(`${baseURL}/?test=1`)
    await expect(page.locator('#grade')).toHaveText(/-?\d+\.\d%/)
    await page.locator('#choose').click()
    await page.locator('#list').getByRole('button',{name:/Kamas Loop/}).click()
    await page.evaluate(() => window.__veloTest.seek(1000))
    await expect(page.locator('#scene')).toHaveAttribute('data-scenery','authored',{timeout:120000})
    await page.locator('#workoutChoose').click()
    await page.locator('#starter').click()
    await expect(page.locator('#workoutDisplay')).toBeVisible()
    await page.waitForTimeout(1200)
    await page.screenshot({path:`${output}/after-${name}.png`,timeout:120000})
    await page.close()
  }

  const context = await browser.newContext({
    viewport:{width:960,height:540},
    deviceScaleFactor:.5,
    recordVideo:{dir:videoDir,size:{width:960,height:540}}
  })
  const page = await context.newPage()
  const video = page.video()
  const externalRequests = []
  page.on('pageerror',error => errors.push(error.message))
  page.on('request',request => {
    if (new URL(request.url()).origin !== baseURL) externalRequests.push(request.url())
  })
  console.log('Recording ride demo...')
  await page.goto(`${baseURL}/?test=1`)
  await expect(page.locator('#grade')).toHaveText(/-?\d+\.\d%/)
  console.log('Demo scene ready.')
  await page.waitForTimeout(2500)
  await page.locator('#power').fill('350')
  console.log('Demo power set.')
  await page.locator('#workoutChoose').click()
  await page.locator('#starter').click()
  console.log('Demo workout selected.')
  await page.getByRole('button',{name:'Start ride',exact:true}).click()
  await expect(page.locator('#time')).not.toHaveText('00:00')
  console.log('Demo ride started.')
  await page.waitForTimeout(1800)
  await page.getByRole('button',{name:'Pause',exact:true}).click()
  console.log('Demo ride paused.')
  page.once('dialog',dialog => dialog.accept())
  await page.locator('#endRide').click()
  await expect(page.locator('#summary')).toBeVisible()
  console.log('Demo summary shown.')
  await page.waitForTimeout(1200)
  await context.close()
  await video.saveAs(`${output}/demo.webm`)
  if (externalRequests.length) throw Error(`Unexpected public requests: ${externalRequests.join(', ')}`)
  if (errors.length) throw Error(`Browser errors: ${errors.join('; ')}`)
  console.log(`Saved screenshots and demo under ${output}/; no external requests.`)
} finally {
  await browser?.close()
  await new Promise((resolve,reject) =>
    server.httpServer.close(error => error ? reject(error) : resolve()))
  await rm(videoDir,{recursive:true,force:true})
}
