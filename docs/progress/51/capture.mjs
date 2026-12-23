import {mkdir,mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {dirname,join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {chromium,expect} from '@playwright/test'

const baseURL = process.env.BASE_URL
const prefix = process.env.PREFIX
if (!baseURL || !prefix) throw new Error('Set BASE_URL and PREFIX')

const output = dirname(fileURLToPath(import.meta.url))
const externalRequests = []
const videoDir = process.env.RECORD_VIDEO === '1'
  ? await mkdtemp(join(tmpdir(),'velo-progress-51-'))
  : undefined
const browser = await chromium.launch({
  args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']
})

try {
  const context = await browser.newContext({
    viewport:{width:960,height:540},
    deviceScaleFactor:.5,
    ...(videoDir ? {recordVideo:{dir:videoDir,size:{width:960,height:540}}} : {})
  })
  await context.route('**/*',async route => {
    const url = new URL(route.request().url())
    if (['http:','https:'].includes(url.protocol) &&
      !['127.0.0.1','localhost'].includes(url.hostname)) {
      externalRequests.push(url.href)
      await route.abort()
      return
    }
    await route.continue()
  })
  await context.addInitScript(() => localStorage.setItem('velo-utah:quality','low'))
  const page = await context.newPage()
  const video = videoDir ? page.video() : undefined
  const errors = []
  page.on('pageerror',error => errors.push(error.message))
  await page.goto(`${baseURL}/?test=1`)
  await expect(page.locator('#grade')).toHaveText(/-?\d+\.\d%/)
  await page.locator('#choose').click()
  await page.locator('#list').getByRole('button',{name:/Guardsman Pass/}).click()
  await page.getByRole('button',{name:'Devices',exact:true}).click()
  if (prefix === 'after') await page.getByLabel('Group ride (simulated peloton)').check()
  else await page.getByLabel('Pace partner').check()
  await page.getByLabel('Target (W/kg)').fill('3')
  await page.getByRole('button',{name:'Close',exact:true}).first().click()
  await page.locator('#power').fill('180')
  await page.getByRole('button',{name:'Start ride',exact:true}).click()
  if (prefix === 'before') await expect(page.locator('#paceGap')).toContainText('Pace partner:')
  else await expect(page.locator('#peloton li')).toHaveCount(5)
  await expect(page.locator('#scene')).toHaveAttribute('data-terrain-quality','low',{timeout:120000})
  if (prefix === 'after')
    await expect(page.locator('#draftStatus')).toContainText('Drafting',{timeout:60000})
  await page.waitForTimeout(10000)

  const frameTimes = await page.evaluate(() => new Promise(resolve => {
    const samples = []
    let previous
    let start
    function frame(now) {
      start ??= now
      if (previous !== undefined) samples.push(now-previous)
      previous = now
      if (now-start < 10000) requestAnimationFrame(frame)
      else resolve(samples)
    }
    requestAnimationFrame(frame)
  }))
  const sorted = [...frameTimes].sort((a,b) => a-b)
  const measurements = {
    samples:frameTimes.length,
    meanMsPerFrame:frameTimes.reduce((sum,value) => sum+value,0)/frameTimes.length,
    medianMsPerFrame:sorted[Math.floor(sorted.length/2)],
    samplesMs:frameTimes.map(value => Math.round(value*10)/10)
  }

  await mkdir(output,{recursive:true})
  await page.setViewportSize({width:1440,height:900})
  await page.waitForTimeout(1000)
  await page.screenshot({path:join(output,`${prefix}-desktop.png`),scale:'css',timeout:120000})
  await page.setViewportSize({width:390,height:844})
  await page.waitForTimeout(1000)
  await page.screenshot({path:join(output,`${prefix}-mobile.png`),scale:'css',timeout:120000})
  if (video) await page.waitForTimeout(4000)
  console.log(JSON.stringify({prefix,measurements,externalRequests,errors},null,2))
  expect(externalRequests).toEqual([])
  expect(errors).toEqual([])
  await context.close()
  if (video) await video.saveAs(join(output,'demo.webm'))
} finally {
  await browser.close()
  if (videoDir) await rm(videoDir,{recursive:true,force:true})
}
