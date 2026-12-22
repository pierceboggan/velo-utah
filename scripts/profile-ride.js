import {mkdir,writeFile} from 'node:fs/promises'
import {build,preview} from 'vite'
import {chromium} from '@playwright/test'

const out = 'docs/progress/41'
await mkdir(out,{recursive:true})
await build()
const server = await preview({preview:{host:'127.0.0.1',port:4175,strictPort:true}})
const results = {desktop:{},mobile:{}}
let browser

async function capture(viewport,deviceScaleFactor,name) {
  await mkdir(`${out}/video-${name}`,{recursive:true})
  const context = await browser.newContext({
    viewport,
    deviceScaleFactor,
    recordVideo:{dir:`${out}/video-${name}`,size:viewport}
  })
  await context.route('**/*',async route => {
    const url = new URL(route.request().url())
    if (url.origin!== 'http://127.0.0.1:4175') return route.abort()
    return route.continue()
  })
  await context.addInitScript(() => {
    localStorage.setItem('velo-utah:quality','medium')
    const counter = window.__rideProfile = {drawCalls:0,triangles:0}
    const gl = WebGL2RenderingContext.prototype
    const drawElements = gl.drawElements, drawArrays = gl.drawArrays
    gl.drawElements = function(mode,count) {
      counter.drawCalls++
      if (mode===this.TRIANGLES) counter.triangles+=count/3
      return drawElements.apply(this,arguments)
    }
    gl.drawArrays = function(mode,first,count) {
      counter.drawCalls++
      if (mode===this.TRIANGLES) counter.triangles+=count/3
      return drawArrays.apply(this,arguments)
    }
  })
  const page = await context.newPage()
  const video = page.video()
  const errors = []
  page.on('pageerror',error => errors.push(error.message))
  await page.goto('http://127.0.0.1:4175/?test=1')
  await page.waitForSelector('#grade')
  await page.waitForTimeout(3000)

  const sample = async distance => {
    await page.evaluate(d => window.__veloTest.seek(d),distance)
    await page.waitForTimeout(1500)
    return page.evaluate(sampleDistance => new Promise(resolve => {
      const profile = window.__rideProfile
      profile.drawCalls = 0
      profile.triangles = 0
      const times = [], start = performance.now()
      let previous
      function frame(now) {
        if (previous!==undefined) times.push(now-previous)
        previous = now
        if (now-start>=3000) {
          times.sort((a,b)=>a-b)
          const p50 = times[Math.floor(times.length*.5)] ?? 0
          const p95 = times[Math.floor(times.length*.95)] ?? 0
          resolve({
            distance:sampleDistance,
            frameP50Ms:+p50.toFixed(2),
            frameP95Ms:+p95.toFixed(2),
            drawCalls:profile.drawCalls,
            triangles:Math.round(profile.triangles)
          })
        } else requestAnimationFrame(frame)
      }
      requestAnimationFrame(frame)
    }))
  }

  for (const distance of [0,500,2000]) results[name][distance] = await sample(distance)
  await page.evaluate(() => window.__veloTest.seek(500))
  await page.waitForTimeout(1000)
  await page.screenshot({path:`${out}/${name}.png`,fullPage:true})
  await context.close()
  await video.saveAs(`${out}/${name}.webm`)
  if (errors.length) throw Error(errors.join('\n'))
}

try {
  browser = await chromium.launch({
    args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']
  })
  await capture({width:960,height:540},1,'desktop')
  await capture({width:390,height:844},1,'mobile')
  await writeFile(`${out}/benchmark.json`,JSON.stringify({
    generatedAt:new Date().toISOString(),
    conditions:{browser:'chromium',quality:'medium',durationSeconds:3,samples:[0,500,2000]},
    results
  },null,2)+'\n')
  console.log(`Wrote ${out}/benchmark.json and desktop/mobile screenshots`)
} finally {
  await browser?.close()
  await new Promise((resolve,reject) => server.httpServer.close(error=>error?reject(error):resolve()))
}
