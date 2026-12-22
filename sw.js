// Vite supplies the manifest and build version.
const shell = new Set(manifest.shell)
const tiles = new Set(manifest.tiles)
const shellCache = 'velo-utah:shell:'+version
const tileCache = 'velo-utah-tiles'

self.addEventListener('install', event => {
  event.waitUntil(caches.open(shellCache).then(cache =>
    cache.addAll(manifest.shell.map(path => new Request(path,{cache:'reload'})))))
})

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys()
    await Promise.all(keys.filter(key => key.startsWith('velo-utah:') && key !== shellCache)
      .map(key => caches.delete(key)))
    if (keys.includes(tileCache)) {
      const cache = await caches.open(tileCache)
      await Promise.all((await cache.keys()).filter(request => !tiles.has(new URL(request.url).pathname))
        .map(request => cache.delete(request)))
    }
    await self.clients.claim()
  })())
})

self.addEventListener('fetch', event => {
  const {request} = event
  const url = new URL(request.url)
  if (request.method !== 'GET' || url.origin !== self.location.origin || request.headers.has('range')) return

  const isTile = !url.search && tiles.has(url.pathname)
  if (!isTile && !shell.has(url.pathname)) return

  event.respondWith((async () => {
    let cache
    try {
      cache = await caches.open(isTile ? tileCache : shellCache)
      const cached = await cache.match(url.pathname)
      if (cached) return cached
    } catch (error) {
      console.warn('Unable to read the offline cache',error)
    }
    const response = await fetch(request)
    if (isTile && cache && response.ok && response.status !== 206 && !response.redirected) {
      event.waitUntil(cache.put(request,response.clone()).catch(error => {
        console.warn('Unable to cache scenery tile',error)
      }))
    }
    return response
  })())
})
