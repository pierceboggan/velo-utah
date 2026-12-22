import {test} from 'node:test'
import assert from 'node:assert/strict'
import {ErgController} from './erg.js'

const settle = () => new Promise(resolve => setImmediate(resolve))
function deferred() {
  let resolve, reject
  const promise = new Promise((ok,fail) => { resolve = ok; reject = fail })
  return {promise,resolve,reject}
}
function fixture({range = {min:0,max:1000,step:5}, acquire, power, grade} = {}) {
  let now = 10000
  const calls = []
  const control = {
    powerRange:range,
    cancelQueued() { calls.push(['cancel']) },
    async setPower(watts,ceiling) {
      calls.push(['power',watts,ceiling])
      if (power) await power(watts)
    },
    async setGrade(value) {
      calls.push(['grade',value])
      if (grade) await grade(value)
    }
  }
  const trainer = {async control() { calls.push(['control']); return acquire ? acquire(control) : control }}
  const erg = new ErgController(trainer,{now:() => now})
  const input = (changes = {}) => ({
    lifecycle:'running',rideId:'ride',skipSequence:0,targetWatts:200,at:now,
    cadence:{value:90,at:now},power:{value:120,at:now},...changes
  })
  const update = changes => erg.update(input(changes))
  const advance = ms => { now += ms }
  return {erg,calls,control,input,update,advance}
}

test('requires fresh workout, power, cadence, ceiling and explicit consent', async () => {
  const f = fixture()
  try {
    f.update()
    assert.throws(() => f.erg.arm(200,false),/consent/)
    assert.throws(() => f.erg.arm(601,true),/ceiling/)
    f.update({cadence:{value:49,at:10000}})
    assert.throws(() => f.erg.arm(200,true),/cadence/)
    f.update({power:{value:100,at:7000}})
    assert.throws(() => f.erg.arm(200,true),/power/)
    f.update({targetWatts:201})
    assert.throws(() => f.erg.arm(200,true),/ceiling/)
    assert.deepEqual(f.calls,[])
  } finally { f.erg.dispose() }
})

test('starts low, ramps at most 25 W per second, quantizes down, and drops immediately', async () => {
  const f = fixture({range:{min:3,max:1003,step:10}})
  try {
    f.update(); f.erg.arm(250,true); await settle()
    assert.deepEqual(f.calls,[['control'],['power',43,250]])
    f.advance(999); f.update(); await settle()
    assert.equal(f.calls.length,2)
    f.advance(1); f.update(); await settle()
    assert.deepEqual(f.calls.at(-1),['power',63,250])
    f.update({targetWatts:24}); await settle()
    assert.deepEqual(f.calls.at(-1),['power',23,250])
    assert.equal(f.erg.snapshot().watts,23)
  } finally { f.erg.dispose(); await settle() }
})

test('watchdog disarms stale signals and resumption requires new consent', async () => {
  const f = fixture()
  try {
    f.update(); f.erg.arm(250,true); await settle()
    f.advance(3000); f.erg.tick(); await settle()
    assert.equal(f.erg.snapshot().armed,false)
    assert.equal(f.erg.snapshot().release,'acknowledged')
    assert.deepEqual(f.calls.slice(-2),[['cancel'],['grade',0]])
    f.update(); await settle()
    assert.equal(f.erg.snapshot().phase,'off')
    assert.throws(() => f.erg.arm(250,false),/consent/)
  } finally { f.erg.dispose() }
})

test('cadence loss, stale power, and stale workout heartbeat each release control', async () => {
  for (const change of [{cadence:{value:0,at:10000}},
    {power:{value:100,at:7000}},{at:7000}]) {
    const f = fixture()
    try {
      f.update(); f.erg.arm(250,true); await settle()
      f.update(change); await settle()
      assert.equal(f.erg.snapshot().armed,false)
      assert.deepEqual(f.calls.slice(-2),[['cancel'],['grade',0]])
    } finally { f.erg.dispose() }
  }
})

test('pause, completion, skip, and changed ride synchronously cancel targets', async () => {
  for (const change of [{lifecycle:'paused'},{lifecycle:'completed'},
    {skipSequence:1},{rideId:'other'}]) {
    const pending = deferred(), f = fixture({power:() => pending.promise})
    try {
      f.update(); f.erg.arm(250,true); await settle()
      f.update(change)
      assert.equal(f.erg.snapshot().armed,false)
      assert.deepEqual(f.calls.at(-1),['cancel'])
      pending.resolve(); await settle()
      assert.deepEqual(f.calls.at(-1),['grade',0])
      assert.equal(f.erg.snapshot().release,'acknowledged')
    } finally { f.erg.dispose() }
  }
})

test('disarm while acquiring releases after acquisition without a power command', async () => {
  const pending = deferred(), f = fixture({acquire:() => pending.promise})
  try {
    f.update(); f.erg.arm(250,true); await settle()
    f.erg.disengage(); pending.resolve(f.control); await settle()
    assert.deepEqual(f.calls,[['control'],['grade',0]])
    assert.equal(f.erg.snapshot().release,'acknowledged')
  } finally { f.erg.dispose() }
})

test('latest lower target is applied after an outstanding command', async () => {
  const pending = deferred()
  let first = true
  const f = fixture({power:() => { if (first) { first = false; return pending.promise } }})
  try {
    f.update(); f.erg.arm(250,true); await settle()
    f.update({targetWatts:20})
    pending.resolve(); await settle(); await settle()
    assert.deepEqual(f.calls.slice(-2),[['power',50,250],['power',20,250]])
  } finally { f.erg.dispose(); await settle() }
})

test('unsupported range and stale acquisition release without setting power', async () => {
  for (const range of [null,{min:51,max:1000,step:1},{min:0,max:1000,step:26}]) {
    const f = fixture({range})
    try {
      f.update(); f.erg.arm(250,true); await settle()
      assert.deepEqual(f.calls,[['control'],['cancel'],['grade',0]])
      assert.equal(f.erg.snapshot().release,'acknowledged')
    } finally { f.erg.dispose() }
  }
  const pending = deferred(), f = fixture({acquire:() => pending.promise})
  try {
    f.update(); f.erg.arm(250,true); f.advance(3000)
    pending.resolve(f.control); await settle()
    assert.deepEqual(f.calls,[['control'],['cancel'],['grade',0]])
  } finally { f.erg.dispose() }
})

test('ambiguous errors and disconnect do not send another command', async () => {
  const f = fixture({power:() => { throw Error('timeout') }})
  try {
    f.update(); f.erg.arm(250,true); await settle()
    assert.equal(f.erg.snapshot().phase,'fault')
    assert.equal(f.erg.snapshot().release,'unconfirmed')
    assert.deepEqual(f.calls,[['control'],['power',50,250],['cancel']])
    assert.throws(() => f.erg.arm(250,true),/cannot/)
  } finally { f.erg.dispose() }
  const pending = deferred(), g = fixture({power:() => pending.promise})
  try {
    g.update(); g.erg.arm(250,true); await settle()
    g.erg.disconnect(); pending.resolve(); await settle()
    assert.equal(g.erg.snapshot().release,'unconfirmed')
    assert.deepEqual(g.calls,[['control'],['power',50,250],['cancel']])
  } finally { g.erg.dispose() }
})

test('flat command failure stays unconfirmed and disposal releases in-flight control', async () => {
  const pending = deferred(), f = fixture({power:() => pending.promise,grade:() => { throw Error('failed') }})
  f.update(); f.erg.arm(250,true); await settle()
  f.erg.dispose()
  assert.equal(f.erg.snapshot().armed,false)
  pending.resolve(); await settle()
  assert.equal(f.erg.snapshot().phase,'fault')
  assert.equal(f.erg.snapshot().release,'unconfirmed')
  assert.deepEqual(f.calls.slice(-2),[['cancel'],['grade',0]])
})

test('disconnect during flat release remains unconfirmed after a late response', async () => {
  const pending = deferred(), f = fixture({grade:() => pending.promise})
  try {
    f.update(); f.erg.arm(250,true); await settle()
    f.erg.disengage(); await settle()
    f.erg.disconnect(); pending.resolve(); await settle()
    assert.equal(f.erg.snapshot().phase,'fault')
    assert.equal(f.erg.snapshot().release,'unconfirmed')
  } finally { f.erg.dispose() }
})
