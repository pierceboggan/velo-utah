import {tileMeters} from './lidar-grid.js'

const R = 6378137, deg = Math.PI/180
const pad = 420*.9, ahead = 800, stride = 100, limit = 256, concurrency = 4

export function tileWindow(course,d,files) {
  const wanted = new Map(), current = new Set()
  for (let offset=0;offset<=ahead;offset+=stride) {
    const p = course.at(Math.min(course.length,Math.max(0,d+offset)))
    const {lon,lat} = course.unproject(p.x,p.z)
    const mx = R*lon*deg, my = R*Math.log(Math.tan(Math.PI/4+lat*deg/2))
    const nearby = []
    for (let tx=Math.floor((mx-pad)/tileMeters);tx<=Math.floor((mx+pad)/tileMeters);tx++)
      for (let ty=Math.floor((my-pad)/tileMeters);ty<=Math.floor((my+pad)/tileMeters);ty++) {
        const key = `${tx}_${ty}`
        if (!files.has(key)) continue
        if (!offset) current.add(key)
        if (!wanted.has(key)) nearby.push({key,tx,ty,far:Math.hypot((tx+.5)*tileMeters-mx,(ty+.5)*tileMeters-my)})
      }
    nearby.sort((a,b) => a.far-b.far)
    for (const tile of nearby) if (wanted.size<limit) wanted.set(tile.key,tile)
    if (d+offset>=course.length) break
  }
  return {wanted,current}
}

export function tileStream(files,load,changed) {
  const tiles = new Map()
  let wanted = new Map(), current = new Set(), active = 0, timer, track, distance
  const clear = () => {
    clearTimeout(timer)
    timer = undefined
    wanted.clear()
    current.clear()
    for (const tile of tiles.values()) tile.controller?.abort()
    tiles.clear()
    track = undefined
    distance = undefined
  }
  const pump = () => {
    clearTimeout(timer)
    timer = undefined
    let retryAt = Infinity
    for (const [key] of wanted) {
      const tile = tiles.get(key)
      if (tile.data || tile.controller || tile.attempts>=3) continue
      if (tile.retryAt>Date.now()) { retryAt = Math.min(retryAt,tile.retryAt); continue }
      if (active>=concurrency) break
      const controller = tile.controller = new AbortController()
      tile.attempts++
      active++
      load(files.get(key),controller.signal).then(data => {
        if (tiles.get(key)!==tile || controller.signal.aborted) return
        tile.data = data
        changed(current.has(key))
      }).catch(error => {
        if (controller.signal.aborted || tiles.get(key)!==tile) return
        console.warn(`Unable to load lidar ${key}`,error)
        tile.retryAt = Date.now()+1000*tile.attempts
      }).finally(() => {
        active--
        tile.controller = undefined
        pump()
      })
    }
    if (Number.isFinite(retryAt)) timer = setTimeout(pump,Math.max(0,retryAt-Date.now()))
  }
  return {
    tiles,clear,
    update(course,d) {
      if (track===course && Math.abs(d-distance)<30) return
      if (track!==course) clear()
      track = course
      distance = d
      ;({wanted,current} = tileWindow(course,d,files))
      for (const [key,tile] of tiles) if (!wanted.has(key)) {
        tile.controller?.abort()
        tiles.delete(key)
      }
      for (const [key,tile] of wanted) if (!tiles.has(key)) tiles.set(key,{...tile,attempts:0})
      pump()
    }
  }
}
