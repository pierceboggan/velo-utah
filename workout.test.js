import test from 'node:test'
import assert from 'node:assert/strict'
import {workoutAt,starterWorkout} from './workout.js'

test('workout targets interpolate ramps and transition exactly at step boundaries', () => {
  const workout = {steps:[
    {label:'Warmup',duration:10,start:.5,end:1},
    {label:'Recovery',duration:5,start:.4,end:.4},
    {label:'Free ride',duration:3,start:null,end:null}
  ]}
  assert.deepEqual(workoutAt(workout,0,200),{label:'Warmup',remaining:10,watts:100})
  assert.deepEqual(workoutAt(workout,5,200),{label:'Warmup',remaining:5,watts:150})
  assert.deepEqual(workoutAt(workout,10,200),{label:'Recovery',remaining:5,watts:80})
  assert.deepEqual(workoutAt(workout,15,200),{label:'Free ride',remaining:3,watts:null})
  assert.equal(workoutAt(workout,18,200),null)
  assert.equal(workoutAt(workout,500,200),null)
  assert.equal(workoutAt(starterWorkout,0,300).watts,150)
})

import {workoutFromBlocks,workoutStatus,powerDelta,saveWorkout,loadWorkouts,deleteWorkout,builtinLibrary} from './workout-library.js'

test('builder expands interval blocks and validates input', () => {
  const w = workoutFromBlocks(' Test ',[
    {type:'warmup',duration:60,low:50,high:75},
    {type:'intervals',repeat:2,on:30,off:10,onPower:120,offPower:50}
  ])
  assert.equal(w.name,'Test')
  assert.deepEqual(w.steps.map(s => s.label),['Warmup','Interval','Recovery','Interval','Recovery'])
  assert.equal(w.total,60+2*40)
  assert.throws(() => workoutFromBlocks('',[{type:'free',duration:60}]),/Name/)
  assert.throws(() => workoutFromBlocks('x',[]),/at least one/)
  assert.throws(() => workoutFromBlocks('x',[{type:'steady',duration:1,low:50}]),/Duration/)
  assert.throws(() => workoutFromBlocks('x',[{type:'bogus'}]),/Unknown/)
  assert.ok(builtinLibrary().every(item => item.total > 0))
})

test('workout status reports next step and power delta', () => {
  const w = workoutFromBlocks('S',[{type:'intervals',repeat:1,on:30,off:30,onPower:100,offPower:50},{type:'free',duration:10}])
  const s = workoutStatus(w,10,200)
  assert.deepEqual([s.label,s.watts,s.remaining,s.next],['Interval',200,20,{label:'Recovery',watts:100}])
  assert.deepEqual(workoutStatus(w,55,200).next,{label:'Free ride',watts:null})
  assert.equal(workoutStatus(w,65,200).next,null)
  assert.equal(workoutStatus(w,70,200),null)
  assert.deepEqual(powerDelta(200,205),{diff:5,state:'on'})
  assert.equal(powerDelta(200,150).state,'low')
  assert.equal(powerDelta(200,260).state,'high')
  assert.equal(powerDelta(null,100),null)
  assert.equal(powerDelta(200,undefined),null)
})

test('library persists to storage and ignores corrupt entries', () => {
  const data = new Map()
  const storage = {getItem:k => data.get(k) ?? null,setItem:(k,v) => data.set(k,v)}
  const saved = saveWorkout(workoutFromBlocks('Mine',[{type:'free',duration:60}]),storage)
  assert.equal(loadWorkouts(storage).length,1)
  saveWorkout(workoutFromBlocks('Mine',[{type:'free',duration:120}]),storage)
  assert.equal(loadWorkouts(storage)[0].total,120)
  data.set('velo-workouts','[{"id":"x","name":"bad","blocks":[{"type":"nope"}]}]')
  assert.deepEqual(loadWorkouts(storage),[])
  data.set('velo-workouts','not json')
  assert.deepEqual(loadWorkouts(storage),[])
  deleteWorkout(saved.id,storage)
})
