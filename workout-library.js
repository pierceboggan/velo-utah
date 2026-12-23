const KEY = 'velo-workouts'
const types = {
  warmup:{label:'Warmup',ramp:true},
  steady:{label:'Steady state'},
  intervals:{label:'Intervals'},
  cooldown:{label:'Cooldown',ramp:true},
  free:{label:'Free ride'}
}
export const blockTypes = Object.entries(types).map(([id,{label}]) => ({id,label}))

export const builtinWorkouts = [
  {id:'builtin-sweet-spot',name:'Sweet spot 2x10',blocks:[
    {type:'warmup',duration:300,low:50,high:75},
    {type:'intervals',repeat:2,on:600,off:300,onPower:90,offPower:55},
    {type:'cooldown',duration:300,low:60,high:40}
  ]},
  {id:'builtin-vo2',name:'VO2 max 5x3',blocks:[
    {type:'warmup',duration:600,low:50,high:75},
    {type:'intervals',repeat:5,on:180,off:180,onPower:115,offPower:50},
    {type:'cooldown',duration:300,low:60,high:40}
  ]},
  {id:'builtin-tempo',name:'Tempo 30',blocks:[
    {type:'warmup',duration:300,low:50,high:70},
    {type:'steady',duration:1800,low:80,high:80},
    {type:'cooldown',duration:300,low:60,high:40}
  ]}
]

function integer(value,min,max,field) {
  if (!Number.isInteger(value) || value < min || value > max) throw Error(`${field} must be a whole number from ${min} to ${max}.`)
  return value
}

export function validateBlock(block) {
  const type = block?.type
  if (!Object.hasOwn(types,type)) throw Error('Unknown block type.')
  if (type === 'intervals') return {type,
    repeat:integer(block.repeat,1,100,'Repeats'),
    on:integer(block.on,5,3600,'Interval seconds'), off:integer(block.off,0,3600,'Recovery seconds'),
    onPower:integer(block.onPower,1,300,'Interval power'), offPower:integer(block.offPower,1,300,'Recovery power')}
  const duration = integer(block.duration,5,14400,'Duration')
  if (type === 'free') return {type,duration}
  const low = integer(block.low,1,300,'Power')
  return {type,duration,low,high:types[type].ramp ? integer(block.high,1,300,'End power') : low}
}

export function workoutFromBlocks(name,blocks) {
  name = String(name ?? '').trim().slice(0,60)
  if (!name) throw Error('Name the workout.')
  if (!Array.isArray(blocks) || !blocks.length) throw Error('Add at least one block.')
  const clean = blocks.map(validateBlock)
  const steps = []
  for (const b of clean) {
    if (b.type === 'intervals') for (let i=0;i<b.repeat;i++) {
      steps.push({label:'Interval',duration:b.on,start:b.onPower/100,end:b.onPower/100})
      if (b.off) steps.push({label:'Recovery',duration:b.off,start:b.offPower/100,end:b.offPower/100})
    } else steps.push({label:types[b.type].label,duration:b.duration,
      start:b.type === 'free' ? null : b.low/100,end:b.type === 'free' ? null : b.high/100})
  }
  const total = steps.reduce((sum,step) => sum+step.duration,0)
  if (total > 24*60*60 || steps.length > 1000) throw Error('Workout exceeds the supported size.')
  return {name,blocks:clean,steps,total}
}

export function loadWorkouts(storage = globalThis.localStorage) {
  try {
    const list = JSON.parse(storage.getItem(KEY) ?? '[]')
    return (Array.isArray(list) ? list : []).flatMap(item => {
      try { return [{id:String(item.id),...workoutFromBlocks(item.name,item.blocks)}] } catch { return [] }
    })
  } catch { return [] }
}

export function saveWorkout(workout,storage = globalThis.localStorage) {
  const list = loadWorkouts(storage).filter(item => item.id !== workout.id && item.name !== workout.name)
  const saved = {...workout,id:workout.id ?? `w-${Date.now().toString(36)}`}
  list.push(saved)
  storage.setItem(KEY,JSON.stringify(list.map(({id,name,blocks}) => ({id,name,blocks}))))
  return saved
}

export function deleteWorkout(id,storage = globalThis.localStorage) {
  const list = loadWorkouts(storage).filter(item => item.id !== id)
  storage.setItem(KEY,JSON.stringify(list.map(({id,name,blocks}) => ({id,name,blocks}))))
}

export function builtinLibrary() {
  return builtinWorkouts.map(item => ({id:item.id,...workoutFromBlocks(item.name,item.blocks),builtin:true}))
}

// Current step plus the next one, for the interval banner and target-vs-actual display.
export function workoutStatus(workout,elapsed,ftp) {
  let remaining = Math.max(0,elapsed)
  for (let i=0;i<workout.steps.length;i++) {
    const step = workout.steps[i]
    if (remaining < step.duration) {
      const fraction = remaining/step.duration
      const next = workout.steps[i+1]
      return {index:i,label:step.label,remaining:step.duration-remaining,
        watts:step.start === null ? null : Math.round(ftp*(step.start+(step.end-step.start)*fraction)),
        next:next ? {label:next.label,watts:next.start === null ? null : Math.round(ftp*next.start)} : null}
    }
    remaining -= step.duration
  }
  return null
}

export function powerDelta(target,actual) {
  if (target === null || actual === undefined || actual === null || !(target > 0)) return null
  const diff = Math.round(actual-target)
  const tolerance = Math.max(5,target*.05)
  return {diff,state:Math.abs(actual-target) <= tolerance ? 'on' : actual > target ? 'high' : 'low'}
}
