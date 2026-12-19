import {advance} from './ride.js'

export function traceDistance(samples, elapsedSeconds) {
  if (elapsedSeconds <= samples[0].elapsedSeconds) return samples[0].distanceMeters
  const last = samples.at(-1)
  if (elapsedSeconds >= last.elapsedSeconds) return last.distanceMeters
  let low = 0, high = samples.length-1
  while (high-low > 1) {
    const mid = Math.floor((low+high)/2)
    if (samples[mid].elapsedSeconds <= elapsedSeconds) low = mid
    else high = mid
  }
  const a = samples[low], b = samples[high]
  return a.distanceMeters+(b.distanceMeters-a.distanceMeters)*
    (elapsedSeconds-a.elapsedSeconds)/(b.elapsedSeconds-a.elapsedSeconds)
}

export function createCompanions({routeKeyForPoints,readLastCompletedTrace} = {}) {
  let request = 0, trace = null, partner = null, replay = false
  return {
    async select(points, length, routeKey) {
      const current = ++request
      trace = null
      partner = null
      replay = false
      if (!readLastCompletedTrace || (routeKey === undefined && !routeKeyForPoints)) return false
      const key = routeKey ?? await routeKeyForPoints(points)
      const samples = await readLastCompletedTrace(key)
      if (current !== request) return false
      if (samples === null) return false
      if (!Array.isArray(samples) || samples.length < 2 ||
        samples.some((sample,i) => !Number.isFinite(sample.elapsedSeconds) ||
          !Number.isFinite(sample.distanceMeters) || sample.elapsedSeconds < 0 ||
          sample.distanceMeters < 0 || (i > 0 &&
            (sample.elapsedSeconds < samples[i-1].elapsedSeconds ||
             sample.distanceMeters < samples[i-1].distanceMeters))) ||
        samples[0].elapsedSeconds !== 0 || samples[0].distanceMeters !== 0 ||
        Math.abs(samples.at(-1).distanceMeters-length) > 1)
        throw Error('The saved ride trace is invalid for this route.')
      trace = samples
      return true
    },
    start({pace, target, kg, past}) {
      partner = pace ? {distance:0,time:0,speed:0,watts:target*kg,kg} : null
      replay = past && !!trace
    },
    step(track, seconds) {
      if (partner && seconds > 0) advance(partner,track,partner.watts,partner.kg,seconds)
    },
    positions(elapsedSeconds) {
      return {
        pace:partner?.distance ?? null,
        past:replay ? traceDistance(trace,elapsedSeconds) : null
      }
    }
  }
}
