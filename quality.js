export const qualities = {
  low:{name:'low',pixelRatio:.6,shadowSize:512,samples:0,terrainSize:240,treeReach:120,maxTrees:900,lod:[20,26],coverStride:3,snowflakes:0,riderDetail:0,proceduralAhead:240},
  medium:{name:'medium',pixelRatio:1,shadowSize:1024,samples:2,terrainSize:320,treeReach:160,maxTrees:2500,lod:[28,36],coverStride:2,snowflakes:420,riderDetail:1,proceduralAhead:336},
  high:{name:'high',pixelRatio:1.6,shadowSize:2048,samples:4,terrainSize:420,treeReach:210,maxTrees:5000,lod:[38,46],coverStride:1,snowflakes:800,riderDetail:2,proceduralAhead:432}
}

const levels = ['low','medium','high']
export const qualitySelection = value => value === 'auto' || Object.hasOwn(qualities,value) ? value : 'auto'

export function adaptiveQuality(initial = 'medium') {
  let level = levels.indexOf(initial), samples = [], elapsed = 0, slow = 0, fast = 0
  if (level < 0) level = 1
  return {
    reset() { samples = []; elapsed = 0; slow = 0; fast = 0 },
    sample(ms) {
      if (!Number.isFinite(ms) || ms <= 0) return levels[level]
      const duration = Math.min(ms,250)
      samples.push(duration)
      elapsed += duration
      if (elapsed < 1000 || samples.length < 5) return levels[level]
      samples.sort((a,b) => a-b)
      const p75 = samples[Math.floor(samples.length*.75)]
      samples = []
      elapsed = 0
      slow = p75 > 22 ? slow+1 : 0
      fast = p75 < 18 ? fast+1 : 0
      if (slow >= 2 && level > 0) { level--; slow = 0; fast = 0 }
      if (fast >= 4 && level < levels.length-1) { level++; slow = 0; fast = 0 }
      return levels[level]
    },
    get level() { return levels[level] }
  }
}
