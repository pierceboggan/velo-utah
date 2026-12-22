// Cross-section of the paved road. Above the Empire Pass lodges, Guardsman Pass Rd turns into a
// narrow, unstriped and sun-bleached mountain road.
export const halfRoad = 3.4

export function roadWear(y) {
  const t = Math.min(1,Math.max(0,(y-2518)/14))
  return t*t*(3-2*t)
}

export const roadHalfWidth = y => halfRoad*(1-.2*roadWear(y))
