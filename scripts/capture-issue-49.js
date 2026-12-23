// Issue 49 evidence: summer ride screenshots, demo recordings and draw-call/triangle counts.
// Usage: ROOT=<checkout> NAME=before|after OUT=docs/progress/49 node scripts/capture-issue-49.js
import {mkdir,mkdtemp,rm,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join,resolve} from 'node:path'
import {build,preview} from 'vite'
import {chromium} from '@playwright/test'

const root = resolve(process.env.ROOT ?? '.'), name = process.env.NAME ?? 'after'
const out = resolve(process.env.OUT ?? 'docs/progress/49'), port = 4176
const distances = [500,2000,4200]
await mkdir(out,{recursive:true})
await build({root,logLevel:'warn'})
const server = await preview({root,preview:{host:'127.0.0.1',port,strictPort:true}})
const origin = `http://127.0.0.1:${port}`
const browser = await chromium.launch({args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']})
const results = {}

async function open(viewport,video) {
  const context = await browser.newContext({viewport,deviceScaleFactor:1,
    ...(video ? {recordVideo:{dir:video,size:viewport}} : {})})
  await context.route('**/*',route => new URL(route.request().url()).origin===origin ? route.continue() : route.abort())
  await context.addInitScript(() => {
    localStorage.setItem('velo-utah:quality','medium')
    localStorage.setItem('velo-utah:lighting','midday')
    localStorage.setItem('velo-utah:season','summer')
    const profile = window.__profile = {calls:0,triangles:0}
    const gl = WebGL2RenderingContext.prototype
    const tris = (mode,count,n=1) => (mode===gl.TRIANGLES ? Math.floor(count/3) : mode===gl.TRIANGLE_STRIP ||
      mode===gl.TRIANGLE_FAN ? Math.max(0,count-2) : 0)*n
    for (const [fn,count,inst] of [['drawElements',1],['drawArrays',2],['drawElementsInstanced',1,3],['drawArraysInstanced',2,3]].map(
      ([f,c,i]) => [f,c,i])) {
      const original = gl[fn]
      gl[fn] = function(mode,...args) {
        profile.calls++
        profile.triangles += tris(mode,fn.startsWith('drawElements') ? args[0] : args[1],inst===undefined ? 1 : args[inst])
        return original.call(this,mode,...args)
      }
    }
  })
  const page = await context.newPage()
  const errors = []
  page.on('pageerror',error => errors.push(error.message))
  await page.goto(`${origin}/?test=1`)
  await page.waitForFunction(() => window.__veloTest?.stats().frame>0,{timeout:120000})
  return {context,page,errors}
}

async function settle(page,distance) {
  await page.evaluate(d => window.__veloTest.seek(d),distance)
  await page.waitForFunction(() => document.querySelector('#scene').dataset.scenery==='authored',null,{timeout:120000})
  await page.waitForTimeout(25000)
}

for (const [label,viewport] of [['desktop',{width:960,height:540}],['mobile',{width:390,height:844}]]) {
  const {context,page,errors} = await open(viewport)
  results[label] = {}
  for (const distance of distances) {
    await settle(page,distance)
    await page.screenshot({path:`${out}/${name}-${label}-${distance}m.png`,scale:'css',timeout:180000})
    // The scene only renders on demand while paused, so measure while the ride is running.
    await page.locator('#power').fill('400')
    await page.locator('#ride').click()
    const sample = await page.evaluate(() => new Promise(resolve => {
      const intervals = [], rendered = [], profile = window.__profile
      let previous, start
      profile.calls = profile.triangles = 0
      const frame = now => {
        const {calls,triangles} = profile
        profile.calls = profile.triangles = 0
        if (previous!==undefined) intervals.push(now-previous)
        if (calls) rendered.push({calls,triangles})
        previous = now
        start ??= now
        if (now-start<12000) return requestAnimationFrame(frame)
        const sorted = intervals.toSorted((a,b) => a-b), mean = key => rendered.reduce((s,r) => s+r[key],0)/(rendered.length || 1)
        resolve({intervals:intervals.length,renderedFrames:rendered.length,
          frameP50Ms:+sorted[Math.floor(sorted.length*.5)].toFixed(1),frameP95Ms:+sorted[Math.floor(sorted.length*.95)].toFixed(1),
          drawCallsPerRenderedFrame:+mean('calls').toFixed(1),trianglesPerRenderedFrame:Math.round(mean('triangles'))})
      }
      requestAnimationFrame(frame)
    }))
    await page.locator('#ride').click()
    results[label][distance] = sample
  }
  await context.close()
  if (errors.length) throw Error(errors.join('\n'))
}

const directory = await mkdtemp(join(tmpdir(),'velo-49-'))
try {
  for (const [label,viewport] of [['desktop',{width:960,height:540}],['mobile',{width:390,height:844}]]) {
    const {context,page,errors} = await open(viewport,directory)
    await settle(page,500)
    await page.locator('#power').fill('400')
    await page.getByRole('button',{name:'Start ride',exact:true}).click()
    await page.waitForTimeout(14000)
    const video = page.video()
    await context.close()
    await video.saveAs(`${out}/${name}-${label}.webm`)
    if (errors.length) throw Error(errors.join('\n'))
  }
} finally {
  await rm(directory,{recursive:true,force:true})
  await browser.close()
  await new Promise(done => server.httpServer.close(done))
}
await writeFile(`${out}/${name}.json`,JSON.stringify({
  generatedAt:new Date().toISOString(),
  conditions:{browser:'Chromium headless with SwiftShader software WebGL (CPU rendering)',quality:'medium',season:'summer',
    lighting:'midday',deviceScaleFactor:1,sampleSeconds:12,
    caveat:'Frame times are software-rendered and are not hardware-GPU numbers; draw-call and triangle counts are renderer-independent.'},
  results
},null,2)+'\n')
console.log(`Wrote ${out}/${name}.json`)
