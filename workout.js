const limit = 24*60*60

export function parseWorkout(source) {
  const xml = new DOMParser().parseFromString(source,'application/xml')
  const root = xml.documentElement
  if (xml.querySelector('parsererror') || xml.doctype || root?.tagName !== 'workout_file')
    throw Error('Choose a valid ZWO workout_file.')
  const allowedMetadata = new Set(['author','name','description','sportType','tags'])
  const children = [...root.children]
  if (children.some(el => el.tagName !== 'workout' && !allowedMetadata.has(el.tagName)))
    throw Error('Unsupported workout metadata.')
  const workouts = children.filter(el => el.tagName === 'workout')
  if (workouts.length !== 1) throw Error('A ZWO must contain one workout.')
  if (children.filter(el => el.tagName === 'sportType').length > 1)
    throw Error('A ZWO must contain at most one sportType.')
  const sport = children.find(el => el.tagName === 'sportType')?.textContent.trim()
  if (sport && sport.toLowerCase() !== 'bike') throw Error('Only cycling workouts are supported.')
  const steps = []
  let total = 0
  if (workouts[0].attributes.length || [...workouts[0].childNodes].some(node => (node.nodeType === 3 || node.nodeType === 4) && node.textContent.trim()))
    throw Error('Unsupported content in workout.')
  function add(label,duration,start,end) {
    total += duration
    if (total > limit || steps.length >= 10000) throw Error('Workout exceeds the supported size.')
    steps.push({label,duration,start,end})
  }
  for (const el of workouts[0].children) {
    const type = el.tagName
    const supported = {
      Warmup:['Duration','PowerLow','PowerHigh'],
      Cooldown:['Duration','PowerLow','PowerHigh'],
      Ramp:['Duration','PowerLow','PowerHigh'],
      SteadyState:['Duration','Power'],
      IntervalsT:['Repeat','OnDuration','OffDuration','OnPower','OffPower'],
      FreeRide:['Duration']
    }
    if (!Object.hasOwn(supported,type)) throw Error(`Unsupported workout step: ${type}.`)
    const attrs = supported[type]
    if (el.children.length || el.textContent.trim() || [...el.attributes].some(attr => !attrs.includes(attr.name)))
      throw Error(`Unsupported content in ${type}.`)
    const number = name => {
      const raw = el.getAttribute(name)
      const value = raw !== null && /^\+?(?:\d+(?:\.\d*)?|\.\d+)$/.test(raw.trim()) ? Number(raw) : NaN
      if (!Number.isFinite(value) || value < 0 || (name.includes('Duration') && value <= 0))
        throw Error(`Invalid ${name} in ${type}.`)
      if (name.includes('Power') && value > 10) throw Error(`Invalid ${name} in ${type}.`)
      return value
    }
    if (type === 'IntervalsT') {
      const repeat = number('Repeat')
      if (!Number.isInteger(repeat) || repeat < 1 || repeat > 5000)
        throw Error('Invalid Repeat in IntervalsT.')
      const on = number('OnDuration'), off = number('OffDuration')
      const onPower = number('OnPower'), offPower = number('OffPower')
      for (let i=0;i<repeat;i++) {
        add('Interval',on,onPower,onPower)
        add('Recovery',off,offPower,offPower)
      }
    } else {
      const duration = number('Duration')
      if (type === 'FreeRide') add('Free ride',duration,null,null)
      else if (type === 'SteadyState') {
        const power = number('Power')
        add('Steady state',duration,power,power)
      } else add(type,duration,number('PowerLow'),number('PowerHigh'))
    }
  }
  if (!steps.length) throw Error('Workout has no steps.')
  return {name:children.find(el => el.tagName === 'name')?.textContent.trim() || 'Imported workout',steps,total}
}

export function workoutAt(workout, elapsed, ftp) {
  let remaining = Math.max(0,elapsed)
  for (const step of workout.steps) {
    if (remaining < step.duration) {
      const fraction = remaining/step.duration
      return {label:step.label, remaining:step.duration-remaining,
        watts:step.start === null ? null : Math.round(ftp*(step.start+(step.end-step.start)*fraction))}
    }
    remaining -= step.duration
  }
  return null
}

export const starterWorkout = {
  name:'Starter session',
  steps:[
    {label:'Warmup',duration:120,start:.5,end:.7},
    {label:'Steady state',duration:180,start:.75,end:.75},
    {label:'Cooldown',duration:120,start:.65,end:.4}
  ],
  total:420
}
