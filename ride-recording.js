const KEY = 'velo-utah:ride-recording:v1'
const MAX_BYTES = 2500000
export const MAX_SAMPLES = 18000
const MAX_TRACES = 10
const MAX_TRACE_SAMPLES = 1500

function read() {
  const value = localStorage.getItem(KEY)
  if (!value) return {checkpoint:null,latest:null,traces:[]}
  const state = JSON.parse(value)
  if (!state || !Array.isArray(state.traces) || !('checkpoint' in state) || !('latest' in state))
    throw Error('Saved ride data is invalid.')
  return state
}

function write(state) {
  const value = JSON.stringify(state)
  if (value.length > MAX_BYTES) throw Error('Ride storage limit reached.')
  localStorage.setItem(KEY,value)
}

export function loadRideState() {
  return read()
}

export function saveCheckpoint(activity) {
  if (activity.samples.length > MAX_SAMPLES) throw Error('Ride recording limit reached.')
  const state = read()
  state.checkpoint = activity
  write(state)
}

export function discardCheckpoint() {
  const state = read()
  state.checkpoint = null
  write(state)
}

export function finishRide(activity, completed) {
  if (activity.samples.length > MAX_SAMPLES) throw Error('Ride recording limit reached.')
  const state = read()
  state.checkpoint = null
  state.latest = activity
  if (completed) {
    const samples = activity.samples
    const count = Math.min(samples.length,MAX_TRACE_SAMPLES)
    const trace = Array.from({length:count},(_,i) => {
      const {elapsedSeconds,distanceMeters} = samples[Math.round(i*(samples.length-1)/Math.max(1,count-1))]
      return {elapsedSeconds,distanceMeters}
    })
    state.traces = state.traces.filter(item => item.routeKey !== activity.routeKey)
    state.traces.push({routeKey:activity.routeKey,trace})
    state.traces = state.traces.slice(-MAX_TRACES)
  }
  write(state)
}

export async function readLastCompletedTrace(routeKey) {
  return read().traces.find(item => item.routeKey === routeKey)?.trace ?? null
}
