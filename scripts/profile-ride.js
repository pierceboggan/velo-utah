import {mkdir,mkdtemp,rm,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {build,preview} from 'vite'
import {chromium} from '@playwright/test'

const out = process.env.PROFILE_OUT ?? 'docs/progress/41'
const evidencePrefix = process.env.PROFILE_NAME ?? 'after'
const durationSeconds = 60
const minimumIntervals = 30
const targetFrameIntervalMs = 1000/60
const distances = [0,500,2000]
await mkdir(out,{recursive:true})
await build({logLevel:'warn'})
const server = await preview({preview:{host:'127.0.0.1',port:4175,strictPort:true}})
const results = {desktop:{},mobile:{}}
let browser

async function createPage(viewport,deviceScaleFactor,recordVideoDir) {
  const context = await browser.newContext({
    viewport,
    deviceScaleFactor,
    ...(recordVideoDir ? {recordVideo:{dir:recordVideoDir,size:viewport}} : {})
  })
  await context.route('**/*',async route => {
    const url = new URL(route.request().url())
    if (url.origin !== 'http://127.0.0.1:4175') return route.abort()
    return route.continue()
  })
  await context.addInitScript(() => {
    localStorage.setItem('velo-utah:quality','medium')
    const profile = window.__rideProfile = {drawCalls:0,triangles:0}
    const gl = WebGL2RenderingContext.prototype
    const triangleCount = (mode,count,instances=1) => {
      const triangles = mode===gl.TRIANGLES ? Math.floor(count/3)
        : mode===gl.TRIANGLE_STRIP || mode===gl.TRIANGLE_FAN ? Math.max(0,count-2) : 0
      return triangles*instances
    }
    const drawElements = gl.drawElements
    gl.drawElements = function(mode,count,...args) {
      profile.drawCalls++
      profile.triangles += triangleCount(mode,count)
      return drawElements.call(this,mode,count,...args)
    }
    const drawArrays = gl.drawArrays
    gl.drawArrays = function(mode,first,count,...args) {
      profile.drawCalls++
      profile.triangles += triangleCount(mode,count)
      return drawArrays.call(this,mode,first,count,...args)
    }
    const drawElementsInstanced = gl.drawElementsInstanced
    gl.drawElementsInstanced = function(mode,count,type,offset,instances,...args) {
      profile.drawCalls++
      profile.triangles += triangleCount(mode,count,instances)
      return drawElementsInstanced.call(this,mode,count,type,offset,instances,...args)
    }
    const drawArraysInstanced = gl.drawArraysInstanced
    gl.drawArraysInstanced = function(mode,first,count,instances,...args) {
      profile.drawCalls++
      profile.triangles += triangleCount(mode,count,instances)
      return drawArraysInstanced.call(this,mode,first,count,instances,...args)
    }
  })
  const page = await context.newPage()
  const errors = []
  page.on('pageerror',error => errors.push(error.message))
  await page.goto('http://127.0.0.1:4175/?test=1')
  await page.waitForSelector('#grade')
  await page.waitForFunction(() => window.__veloTest?.stats().frame > 0,{timeout:120000})
  return {context,page,errors}
}

async function startRide(page,distance) {
  const previousFrame = await page.evaluate(d => {
    const frame = window.__veloTest.stats().frame
    window.__veloTest.seek(d)
    return frame
  },distance)
  await page.waitForFunction(frame => window.__veloTest.stats().frame > frame,previousFrame,{timeout:120000})
  await page.locator('#power').fill('400')
  await page.getByRole('button',{name:'Start ride',exact:true}).click()
  await page.waitForFunction(() => document.querySelector('#ride').textContent === 'Pause')
}

async function capture(viewport,deviceScaleFactor,name) {
  const {context,page,errors} = await createPage(viewport,deviceScaleFactor)
  await page.waitForTimeout(5000)
  await startRide(page,0)
  const sample = async distance => {
    const previousFrame = await page.evaluate(d => {
      const frame = window.__veloTest.stats().frame
      window.__veloTest.seek(d)
      return frame
    },distance)
    await page.waitForFunction(frame => window.__veloTest.stats().frame > frame,previousFrame,{timeout:120000})
    const result = await page.evaluate(({distance,durationSeconds,targetFrameIntervalMs,minimumIntervals}) =>
      new Promise((resolve,reject) => {
        const percentile = (sorted,index) => sorted[Math.min(sorted.length-1,Math.ceil(sorted.length*index)-1)]
        const intervals = [], rendered = []
        const profile = window.__rideProfile
        let previousTime, startTime
        profile.drawCalls = 0
        profile.triangles = 0
        function frame(now) {
          const drawCalls = profile.drawCalls, triangles = profile.triangles
          profile.drawCalls = 0
          profile.triangles = 0
          if (previousTime !== undefined) intervals.push(now-previousTime)
          if (drawCalls) rendered.push({drawCalls,triangles})
          previousTime = now
          startTime ??= now
          if (now-startTime >= durationSeconds*1000) {
            if (intervals.length < minimumIntervals) {
              reject(Error(`Only ${intervals.length} requestAnimationFrame intervals captured at ${distance} m`))
              return
            }
            if (!rendered.length) {
              reject(Error(`No rendered frames captured at ${distance} m`))
              return
            }
            const sorted = intervals.toSorted((a,b) => a-b)
            const elapsedMs = now-startTime
            resolve({
              distance,
              durationSeconds:+(elapsedMs/1000).toFixed(2),
              frameIntervals:intervals.length,
              framesPerSecond:+(intervals.length*1000/elapsedMs).toFixed(2),
              frameP50Ms:+percentile(sorted,.5).toFixed(2),
              frameP95Ms:+percentile(sorted,.95).toFixed(2),
              framesAtOrBelowTarget:intervals.filter(value => value<=targetFrameIntervalMs).length,
              renderedFrames:rendered.length,
              drawCallsPerRenderedFrame:+(rendered.reduce((sum,value) => sum+value.drawCalls,0)/rendered.length).toFixed(1),
              trianglesPerRenderedFrame:+(rendered.reduce((sum,value) => sum+value.triangles,0)/rendered.length).toFixed(1)
            })
          } else requestAnimationFrame(frame)
        }
        requestAnimationFrame(frame)
      }),{distance,durationSeconds,targetFrameIntervalMs,minimumIntervals})
    return result
  }

  for (const distance of distances) results[name][distance] = await sample(distance)
  await page.screenshot({path:`${out}/${evidencePrefix}-${name}.png`,fullPage:true,scale:'css'})
  await context.close()
  if (errors.length) throw Error(errors.join('\n'))

  const videoDirectory = await mkdtemp(join(tmpdir(),'velo-ride-video-'))
  let demo, closed = false
  try {
    demo = await createPage(viewport,deviceScaleFactor,videoDirectory)
    const video = demo.page.video()
    await startRide(demo.page,500)
    await demo.page.waitForTimeout(8000)
    await demo.context.close()
    closed = true
    await video.saveAs(`${out}/${evidencePrefix}-${name}.webm`)
    if (demo.errors.length) throw Error(demo.errors.join('\n'))
  } finally {
    if (demo && !closed) await demo.context.close()
    await rm(videoDirectory,{recursive:true,force:true})
  }
}

try {
  browser = await chromium.launch({
    args:['--use-angle=swiftshader','--enable-unsafe-swiftshader','--disable-background-timer-throttling']
  })
  await capture({width:960,height:540},.5,'desktop')
  await capture({width:390,height:844},.5,'mobile')
  await writeFile(`${out}/benchmark.json`,JSON.stringify({
    generatedAt:new Date().toISOString(),
    conditions:{
      browser:'Chromium headless with SwiftShader software WebGL',
      quality:'medium',
      viewport:{desktop:{width:960,height:540},mobile:{width:390,height:844}},
      deviceScaleFactor:.5,
      durationSeconds,
      minimumFrameIntervals:minimumIntervals,
      targetFrameIntervalMs:+targetFrameIntervalMs.toFixed(2),
      samples:distances,
      assets:'Local production build only; external requests blocked',
      caveat:'Software-rendered results are environment-specific and are not hardware-GPU performance claims.'
    },
    results
  },null,2)+'\n')
  console.log(`Wrote ${out}/benchmark.json and desktop/mobile screenshots and videos`)
} finally {
  await browser?.close()
  await new Promise((resolve,reject) => server.httpServer.close(error=>error?reject(error):resolve()))
}
