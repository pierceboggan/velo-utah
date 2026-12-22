import {test,expect} from '@playwright/test'
import {readdir} from 'node:fs/promises'

test('precache the shell and retain only current tiles for offline reuse', async ({page,context}) => {
  const assets = await readdir(new URL('../dist/assets/',import.meta.url))
  const lidar = '/assets/'+assets.find(name => name.endsWith('.lid'))
  const scenery = '/assets/'+assets.find(name => name.endsWith('.bin'))
  const obsolete = '/assets/obsolete.lid'
  await page.goto('/mark.svg')
  const shellPaths = await page.evaluate(async ({lidar,scenery,obsolete}) => {
    const tiles = await caches.open('velo-utah-tiles')
    await tiles.put(lidar,new Response('retained tile'))
    await tiles.put(obsolete,new Response('old tile'))
    await caches.open('velo-utah:old-shell')
    const controlled = new Promise(resolve => {
      navigator.serviceWorker.addEventListener('controllerchange',resolve,{once:true})
    })
    await navigator.serviceWorker.register('/sw.js')
    await controlled
    const keys = await caches.keys()
    const shell = await caches.open(keys.find(key => key.startsWith('velo-utah:shell:')))
    if (keys.includes('velo-utah:old-shell') || await tiles.match(obsolete) || await tiles.match(scenery)) {
      throw Error('Unexpected cache entry after activation')
    }
    return (await shell.keys()).map(request => new URL(request.url).pathname)
  },{lidar,scenery,obsolete})
  expect(shellPaths).toEqual(expect.arrayContaining([
    '/','/mark.svg','/manifest.webmanifest','/draco/draco_wasm_wrapper.js','/draco/draco_decoder.wasm',
    ...assets.filter(name => /\.(js|css)$/.test(name)).map(name => '/assets/'+name)
  ]))
  expect(shellPaths.filter(path => /\.(lid|bin)$/.test(path))).toEqual([])

  const downloadedBytes = await page.evaluate(async ({scenery}) => {
    const keys = await caches.keys()
    const shell = await caches.open(keys.find(key => key.startsWith('velo-utah:shell:')))
    await shell.delete('/mark.svg')
    const mark = await fetch('/mark.svg',{cache:'reload'})
    if (!mark.ok) throw Error(`Shell fallback returned ${mark.status}`)
    const tile = await fetch(scenery,{cache:'reload'})
    if (!tile.ok) throw Error(`Tile fetch returned ${tile.status}`)
    return (await tile.arrayBuffer()).byteLength
  },{scenery})
  expect(downloadedBytes).toBeGreaterThan(0)
  await expect.poll(() => page.evaluate(async path => {
    const tiles = await caches.open('velo-utah-tiles')
    return !!(await tiles.match(path))
  },scenery)).toBe(true)

  await context.setOffline(true)
  await expect(page.evaluate(async ({lidar,scenery}) => ({
    lidar:await (await fetch(lidar,{cache:'reload'})).text(),
    scenery:(await (await fetch(scenery,{cache:'reload'})).arrayBuffer()).byteLength
  }),{lidar,scenery})).resolves.toEqual({lidar:'retained tile',scenery:downloadedBytes})
})
