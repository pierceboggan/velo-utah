export function seededRandom(seed) {
  let state = seed >>> 0 || 0x6d2b79f5
  return () => {
    state = (Math.imul(state,1664525)+1013904223)>>>0
    return state/4294967296
  }
}
