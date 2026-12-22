const turn = 2*Math.PI
export const wheelRadius = .34

export function advanceCrank(angle,rpm,seconds) {
  return (angle + (Number.isFinite(rpm) && rpm > 0 ? rpm*seconds*turn/60 : 0))%turn
}

export function advanceWheel(angle,meters) {
  return (angle + meters/wheelRadius)%turn
}

export function standingEffort(rpm,grade,watts) {
  if (!(rpm > 0) || !(watts > 0)) return 0
  return Math.min(1,Math.max(0,(grade-6)/3,(watts-310)/110))
}
