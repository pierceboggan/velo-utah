// Vite supplies the hashed build filenames. Keep each version until its windows close.
const version = 'velo-utah:'+files.join(',')
self.addEventListener('install', event => {
  event.waitUntil(caches.open(version).then(cache => cache.addAll(files)))
})
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(
    keys.filter(key => key.startsWith('velo-utah:') && key !== version).map(key => caches.delete(key))
  )))
})
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url)
  if (url.origin === location.origin && files.includes(url.pathname)) {
    event.respondWith(caches.open(version).then(cache => cache.match(url.pathname)))
  }
})
