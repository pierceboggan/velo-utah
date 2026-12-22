import test from 'node:test'
import assert from 'node:assert/strict'
import {bikeData,heartData,simulation,controller,connect,GradeNotConfirmed} from './devices.js'

const view = bytes => new DataView(Uint8Array.from(bytes).buffer)
function bluetooth(t,value) {
  const original = Object.getOwnPropertyDescriptor(globalThis,'navigator')
  Object.defineProperty(globalThis,'navigator',{configurable:true,value:{bluetooth:value}})
  t.after(() => {
    if (original) Object.defineProperty(globalThis,'navigator',original)
    else delete globalThis.navigator
  })
}

test('malformed sensor packets fail explicitly', () => {
  for (const bytes of [[],[0],[64,0,0,0],[4,0,0,0,120]])
    assert.throws(() => bikeData(view(bytes)),RangeError)
  for (const bytes of [[],[0],[1,12]])
    assert.throws(() => heartData(view(bytes)),RangeError)
})

test('simulation encodes signed hundredths of a percent and preserves FTMS coefficients', () => {
  for (const [grade,encoded] of [[-20,-500],[-2.25,-225],[0,0],[3.75,375],[20,1000]]) {
    const bytes = simulation(grade)
    assert.equal(new DataView(bytes.buffer).getInt16(3,true),encoded)
    assert.deepEqual([...bytes.slice(0,3)],[17,0,0])
    assert.deepEqual([...bytes.slice(5)],[40,51])
  }
})

test('trainer commands wait for matching indications and send only the newest queued grade', async () => {
  const point = new EventTarget()
  const sent = []
  let written
  point.startNotifications = async () => {}
  const indicate = bytes => {
    point.value = view(bytes)
    point.dispatchEvent(new Event('characteristicvaluechanged'))
  }
  point.writeValueWithResponse = async bytes => {
    sent.push([...bytes])
    if (bytes[0] !== 17) indicate([128,bytes[0],1])
    else written?.()
  }
  const grade = await controller(point)
  const firstWrite = new Promise(resolve => { written = resolve })
  const first = grade(2)
  const second = grade(8)
  const flat = grade(0)
  await firstWrite
  indicate([128,7,1])
  indicate([128,17])
  assert.equal(sent.length,3)
  const secondWrite = new Promise(resolve => { written = resolve })
  indicate([128,17,1])
  await first
  await secondWrite
  assert.equal(sent.length,4)
  assert.deepEqual(sent[3],[...simulation(0)])
  indicate([128,17,1])
  await Promise.all([second,flat])
})

test('a grade timeout retries once and leaves the controller usable', async t => {
  t.mock.timers.enable({apis:['setTimeout']})
  const point = new EventTarget()
  point.startNotifications = async () => {}
  const writes = []
  let respond = false
  point.writeValueWithResponse = async bytes => {
    writes.push([...bytes])
    if (bytes[0] !== 17 || respond) {
      point.value = view([128,bytes[0],1])
      point.dispatchEvent(new Event('characteristicvaluechanged'))
    }
  }
  const grade = await controller(point)
  const first = grade(2)
  const retried = new Promise(resolve => {
    const write = point.writeValueWithResponse
    point.writeValueWithResponse = bytes => {
      const result = write(bytes)
      resolve()
      return result
    }
  })
  t.mock.timers.tick(3500)
  await retried
  const rejection = assert.rejects(first,GradeNotConfirmed)
  t.mock.timers.tick(3500)
  await rejection
  respond = true
  await grade(4)
  assert.deepEqual(writes.slice(2),[simulation(2),simulation(2),simulation(4)].map(bytes => [...bytes]))
})

test('consecutive grade failures stop control, and a confirmed grade resets the count', async () => {
  const point = new EventTarget()
  point.startNotifications = async () => {}
  let accept = false
  let writes = 0
  point.writeValueWithResponse = async ([op]) => {
    writes++
    point.value = view([128,op,op !== 17 || accept ? 1 : 4])
    point.dispatchEvent(new Event('characteristicvaluechanged'))
  }
  const grade = await controller(point)
  for (let i=0;i<2;i++) await assert.rejects(grade(2),GradeNotConfirmed)
  accept = true
  await grade(2)
  accept = false
  for (let i=0;i<2;i++) await assert.rejects(grade(2),GradeNotConfirmed)
  await assert.rejects(grade(2),error => !(error instanceof GradeNotConfirmed) && /FTMS 4/.test(error.message))
  const stoppedAt = writes
  await assert.rejects(grade(0),/FTMS 4/)
  assert.equal(writes,stoppedAt)
})

test('a missing trainer indication times out', async t => {
  t.mock.timers.enable({apis:['setTimeout']})
  const point = new EventTarget()
  point.startNotifications = async () => {}
  point.writeValueWithResponse = async () => {}
  const result = controller(point)
  const rejection = assert.rejects(result,/Trainer response timed out/)
  await Promise.resolve()
  t.mock.timers.tick(3500)
  await rejection
})

test('disconnecting control cancels the grade in flight and the queued grade', async () => {
  const point = new EventTarget()
  point.startNotifications = async () => {}
  const writes = []
  point.writeValueWithResponse = async ([op]) => {
    writes.push(op)
    if (op !== 17) {
      point.value = view([128,op,1])
      point.dispatchEvent(new Event('characteristicvaluechanged'))
    }
  }
  const connection = new AbortController()
  const grade = await controller(point,connection.signal)
  const pending = Promise.allSettled([grade(4),grade(0)])
  connection.abort(Error('Disconnected'))
  for (const result of await pending) {
    assert.equal(result.status,'rejected')
    assert.equal(result.reason,connection.signal.reason)
  }
  assert.deepEqual(writes,[0,7,17])
})

test('connection errors disconnect the device and reach the caller', async t => {
  let disconnected = false
  const device = new EventTarget()
  device.gatt = {
    connect:async () => { throw Error('Pairing failed') },
    disconnect:() => { disconnected = true }
  }
  bluetooth(t,{requestDevice:async () => device})
  await assert.rejects(connect('trainer',() => {},() => {}),/Pairing failed/)
  assert.equal(disconnected,true)
})

function fakeTrainer(t) {
  const device = new EventTarget()
  const sensor = new EventTarget()
  sensor.startNotifications = async () => {}
  const state = {attempts:0,pairings:0,available:true}
  device.gatt = {
    connect: async () => {
      state.attempts++
      if (!state.available) throw Error('Out of range')
      return {getPrimaryService:async () => ({getCharacteristic:async () => sensor})}
    },
    disconnect: () => device.dispatchEvent(new Event('gattserverdisconnected'))
  }
  bluetooth(t,{requestDevice:async () => {
    state.pairings++
    return device
  }})
  return {state,device,power:() => {
    sensor.value = view([64,0,0,0,100,0])
    sensor.dispatchEvent(new Event('characteristicvaluechanged'))
  }}
}

test('a trainer retries on the same device, then subscribes once on recovery', async t => {
  t.mock.timers.enable({apis:['setTimeout']})
  const {state,device,power} = fakeTrainer(t)
  const readings = []
  let reconnecting = 0
  const {promise,resolve} = Promise.withResolvers()
  const trainer = await connect('trainer',data => readings.push(data),assert.fail,{
    reconnecting:() => reconnecting++,
    reconnected:resolve
  })
  power()
  state.available = false
  device.gatt.disconnect()
  assert.equal(trainer.connected,false)
  assert.equal(reconnecting,1)
  power()
  t.mock.timers.tick(999)
  assert.equal(state.attempts,1)
  t.mock.timers.tick(1)
  await Promise.resolve()
  await Promise.resolve()
  assert.equal(state.attempts,2)
  state.available = true
  t.mock.timers.tick(1999)
  assert.equal(state.attempts,2)
  t.mock.timers.tick(1)
  await promise
  assert.equal(trainer.connected,true)
  assert.equal(state.attempts,3)
  assert.equal(state.pairings,1)
  power()
  assert.deepEqual(readings,[{power:100},{power:100}])
})

test('trainer reconnect stops at the deadline even with a pending GATT connection', async t => {
  t.mock.timers.enable({apis:['setTimeout']})
  const {device,power} = fakeTrainer(t)
  const reasons = []
  const trainer = await connect('trainer',assert.fail,reason => reasons.push(reason))
  const retry = Promise.withResolvers()
  const open = device.gatt.connect
  device.gatt.connect = () => retry.promise
  device.gatt.disconnect()
  t.mock.timers.tick(1000)
  t.mock.timers.tick(29000)
  assert.match(reasons[0],/Could not reconnect/)
  retry.resolve(await open())
  await Promise.resolve()
  power()
  assert.equal(trainer.connected,false)
  assert.equal(reasons.length,1)
})

test('intentional disconnect cancels trainer reconnect; heart straps do not retry', async t => {
  t.mock.timers.enable({apis:['setTimeout']})
  const {state,device} = fakeTrainer(t)
  const reasons = []
  const trainer = await connect('trainer',assert.fail,reason => reasons.push(reason))
  device.gatt.disconnect()
  trainer.disconnect()
  t.mock.timers.tick(30000)
  assert.equal(state.attempts,1)
  assert.equal(reasons.length,1)
  await connect('heart',assert.fail,reason => reasons.push(reason))
  device.gatt.disconnect()
  t.mock.timers.tick(30000)
  assert.equal(state.attempts,2)
  assert.equal(reasons.length,2)
})

test('missing Bluetooth support reports browser requirements', async t => {
  bluetooth(t,undefined)
  await assert.rejects(connect('trainer',() => {},() => {}),/Chrome or Edge on localhost or HTTPS/)
})
