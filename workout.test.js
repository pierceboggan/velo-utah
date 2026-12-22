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
