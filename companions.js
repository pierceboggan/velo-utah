import {advance,draftFactor} from './ride.js'

export function draftStrength(gapMeters) {
  if (!Number.isFinite(gapMeters) || gapMeters <= .8 || gapMeters >= 14) return 0
  const fadeIn = Math.min((gapMeters-.8)/1.2,1)
  return fadeIn*Math.max(0,1-Math.max(0,gapMeters-2)/12)
}

export function paceFormationOffset(gapMeters) {
  const progress = Number.isFinite(gapMeters) ? Math.min(Math.max(gapMeters/3,0),1) : 0
  const smooth = progress*progress*(3-2*progress)
  return .65+.9*smooth
}

export const groupRiders = [
  {name:'Ava',mult:1.06,head:12,lane:.9,surge:.045,period:43,phase:0,jersey:'#e8573a',paint:'#a63a24'},
  {name:'Ben',mult:1.02,head:8,lane:-.95,surge:.035,period:51,phase:1.7,jersey:'#f2c230',paint:'#9c7a12'},
  {name:'Cruz',mult:.98,head:5,lane:.45,surge:.04,period:37,phase:3.1,jersey:'#4fb477',paint:'#2c7a4d'},
  {name:'Dee',mult:.94,head:2,lane:-.5,surge:.03,period:47,phase:4.4,jersey:'#e46fae',paint:'#a8447a'},
  {name:'Eli',mult:.9,head:0,lane:1.45,surge:.05,period:59,phase:5.6,jersey:'#f1f3f5',paint:'#7b8791'}
]

// Smooth, deterministic pace variation so the group surges and eases without random jumps.
export function groupPower(rider, baseWatts, seconds) {
  return baseWatts*rider.mult*(1+rider.surge*Math.sin(2*Math.PI*seconds/rider.period+rider.phase))
}

// The nearest rider ahead gives the draft; null when nobody is close enough ahead.
export function draftSource(distance, candidates) {
  let best = null
  for (const {id,distance:other} of candidates) {
    const gap = other-distance
    if (!Number.isFinite(gap) || gap <= 0 || gap >= 30 || (best && gap >= best.gap)) continue
    best = {id,gap,factor:draftFactor(gap),strength:draftStrength(gap)}
  }
  return best
}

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
  let request = 0, trace = null, partner = null, replay = false, group = []
  return {
    async select(points, length, routeKey) {
      const current = ++request
      trace = null
      partner = null
      replay = false
      group = []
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
    start({pace, target, kg, past, peloton}) {
      partner = pace ? {distance:0,time:0,speed:0,watts:target*kg,kg} : null
      replay = past && !!trace
      group = peloton ? groupRiders.map(rider => ({
        ...rider,distance:rider.head,time:0,speed:0,base:target*kg,kg,watts:target*kg*rider.mult,draft:0
      })) : []
    },
    step(track, seconds) {
      if (partner && seconds > 0) advance(partner,track,partner.watts,partner.kg,seconds)
      if (seconds <= 0) return
      for (const rider of group) {
        const ahead = draftSource(rider.distance,group.filter(other => other !== rider)
          .map(other => ({id:other.name,distance:other.distance})))
        rider.draft = ahead?.factor ?? 0
        rider.watts = groupPower(rider,rider.base,rider.time)
        advance(rider,track,rider.watts,rider.kg,seconds,rider.draft)
      }
    },
    positions(elapsedSeconds, riderDistance) {
      const pace = partner?.distance ?? null
      const riders = group.map(({name,distance,watts,lane,jersey,paint,draft}) =>
        ({name,distance,watts:Math.round(watts),lane,jersey,paint,drafting:draft > 0}))
      const candidates = [...riders.map(r => ({id:r.name,distance:r.distance})),
        ...(pace === null ? [] : [{id:'Pace partner',distance:pace}])]
      return {
        pace,
        past:replay ? traceDistance(trace,elapsedSeconds) : null,
        group:riders,
        draft:Number.isFinite(riderDistance) ? draftSource(riderDistance,candidates) : null
      }
    }
  }
}
