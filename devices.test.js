import test from 'node:test'
import assert from 'node:assert/strict'
import {bikeData,heartData,simulation,controller,connect} from './devices.js'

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

test('trainer commands wait for matching indications before sending the next grade', async () => {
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
  const second = grade(0)
  await firstWrite
  indicate([128,7,1])
  indicate([128,17])
  assert.equal(sent.length,3)
  const secondWrite = new Promise(resolve => { written = resolve })
  indicate([128,17,1])
  await first
  await secondWrite
  assert.equal(sent.length,4)
  indicate([128,17,1])
  await second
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

test('connection errors disconnect the device and reach the caller', async t => {
  let disconnected = false
  const device = {gatt:{
    connect:async () => { throw Error('Pairing failed') },
    disconnect:() => { disconnected = true }
  }}
  bluetooth(t,{requestDevice:async () => device})
  await assert.rejects(connect('trainer',() => {},() => {}),/Pairing failed/)
  assert.equal(disconnected,true)
})

test('missing Bluetooth support reports browser requirements', async t => {
  bluetooth(t,undefined)
  await assert.rejects(connect('trainer',() => {},() => {}),/Chrome or Edge on localhost or HTTPS/)
})
