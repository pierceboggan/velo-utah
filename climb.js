export const gradeWindow = 100

export function routePreview(track) {
  const window = Math.min(gradeWindow,track.length)
  const lastStart = track.length-window
  let steepestGrade = 0
  function measure(start) {
    if (start < 0 || start > lastStart) return
    const grade = 100*(track.at(start+window).y-track.at(start).y)/window
    steepestGrade = Math.max(steepestGrade,grade)
  }
  measure(0)
  measure(lastStart)
  // A sliding window over a linear sample path peaks when either end meets a sample.
  const step = track.length/(track.path.length-1)
  for (let i=0;i<track.path.length;i++) {
    measure(i*step)
    measure(i*step-window)
  }
  return {length:track.length,gain:track.gain,steepestGrade,window}
}

export function routeRemaining(track,distance) {
  const d = Math.max(0,Math.min(track.length,distance))
  return {distance:track.length-d,gain:Math.max(0,track.gain-track.at(d).gain)}
}
