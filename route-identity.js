// Hash the original geographic points, before projection or smoothing.
export function routeKeyForPoints(points) {
  const bytes = new TextEncoder().encode(JSON.stringify(points))
  let hash = 0xcbf29ce484222325n
  for (const byte of bytes) {
    hash ^= BigInt(byte)
    hash = BigInt.asUintN(64,hash*0x100000001b3n)
  }
  return `route-v1-${hash.toString(16).padStart(16,'0')}`
}
