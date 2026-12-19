import test from 'node:test'
import assert from 'node:assert/strict'
import { encodeFit, encodeRecordedRide } from './fit-export.js'

function decodeMessages(fit) {
  const view = new DataView(fit.buffer, fit.byteOffset, fit.byteLength)
  const end = 14 + view.getUint32(4, true)
  const definitions = new Map()
  const messages = []
  for (let offset = 14; offset < end;) {
    const header = fit[offset++]
    const local = header & 0x0f
    if (header & 0x40) {
      const architecture = fit[offset + 1]
      const global = architecture
        ? view.getUint16(offset + 2, false)
        : view.getUint16(offset + 2, true)
      const count = fit[offset + 4]
      offset += 5
      const fields = []
      for (let i = 0; i < count; i++) {
        fields.push({ number: fit[offset], size: fit[offset + 1], baseType: fit[offset + 2] })
        offset += 3
      }
      definitions.set(local, { global, fields })
      continue
    }
    const definition = definitions.get(local)
    assert.ok(definition, `local message ${local} has a definition`)
    const fields = {}
    for (const field of definition.fields) {
      const raw = fit.slice(offset, offset + field.size)
      offset += field.size
      if (field.size === 1) fields[field.number] = raw[0]
      else if (field.size === 2) fields[field.number] = view.getUint16(offset - 2, true)
      else if (field.baseType === 0x85) fields[field.number] = view.getInt32(offset - 4, true)
      else fields[field.number] = view.getUint32(offset - 4, true)
    }
    messages.push({
      global: definition.global,
      fields,
      fieldNumbers: definition.fields.map(field => field.number)
    })
  }
  assert.equal(end, fit.length - 2)
  return messages
}

function timestamp(seconds) {
  return Date.UTC(2026, 0, 1, 0, 0, seconds)
}

test('recorded ride exports distance and pause events', () => {
  const messages = decodeMessages(encodeRecordedRide({
    samples:[
      {timestamp:timestamp(0),distanceMeters:0},
      {timestamp:timestamp(10),distanceMeters:100,power:200},
      {timestamp:timestamp(70),distanceMeters:100},
      {timestamp:timestamp(80),distanceMeters:200}
    ],
    events:[
      {timestamp:timestamp(0),type:'start'},
      {timestamp:timestamp(10),type:'stop'},
      {timestamp:timestamp(70),type:'start'},
      {timestamp:timestamp(80),type:'stop'}
    ]
  }))
  const session = messages.find(message => message.global === 18)
  assert.equal(session.fields[8],20000)
  assert.equal(session.fields[9],20000)
  assert.deepEqual(messages.filter(message => message.global === 21).map(message => message.fields[1]),[0,1,0,1])
})

test('encodes ordered telemetry while leaving missing sensor values invalid', () => {
  const fit = encodeFit({
    samples: [
      { timestamp: timestamp(0), latitude: 40, longitude: -111, distance: 0, speed: 0, heartRate: 120 },
      { timestamp: timestamp(5), latitude: 40.001, longitude: -111.001, distance: 25, speed: 5 }
    ]
  })
  assert.deepEqual([...fit.slice(8, 12)], [0x2e, 0x46, 0x49, 0x54])
  const records = decodeMessages(fit).filter(message => message.global === 20)
  assert.equal(records.length, 2)
  assert.equal(records[0].fields[3], 120)
  assert.equal(records[1].fields[3], 0xff)
  assert.equal(records[1].fields[6], 5000)
  assert.equal(records[0].fields[253], records[1].fields[253] - 5)
})

test('represents timestamp gaps and explicit pauses with timer events', () => {
  const messages = decodeMessages(encodeFit({
    samples: [
      { timestamp: timestamp(0), paused: false },
      { timestamp: timestamp(10), paused: true },
      { timestamp: timestamp(70) },
      { timestamp: timestamp(75) },
      { timestamp: timestamp(80), paused: false },
      { timestamp: timestamp(90) }
    ]
  }))
  const events = messages.filter(message => message.global === 21)
  assert.deepEqual(events.map(message => [message.fields[253], message.fields[1]]), [
    [events[0].fields[253], 0],
    [events[0].fields[253] + 10, 1],
    [events[0].fields[253] + 80, 0],
    [events[0].fields[253] + 90, 1]
  ])
  const session = messages.find(message => message.global === 18)
  assert.equal(session.fields[7], 90000)
  assert.equal(session.fields[8], 20000)
})

test('encodes partial activity snapshots without a completion event', () => {
  const messages = decodeMessages(encodeFit({
    complete: false,
    samples: [{ timestamp: '2026-01-01T00:00:00Z' }]
  }))
  assert.ok(messages.some(message => message.global === 19))
  assert.ok(messages.some(message => message.global === 18))
  assert.ok(!messages.some(message => message.global === 34))
  assert.deepEqual(messages.filter(message => message.global === 21).map(message => message.fields[1]), [0])
})

test('keeps lap end coordinates out of the session field definition', () => {
  const messages = decodeMessages(encodeFit({
    samples: [
      { timestamp: timestamp(0), latitude: 40, longitude: -111 },
      { timestamp: timestamp(10), latitude: 40.1, longitude: -111.1 }
    ]
  }))
  const lap = messages.find(message => message.global === 19)
  const session = messages.find(message => message.global === 18)
  assert.ok(lap.fieldNumbers.includes(5))
  assert.ok(lap.fieldNumbers.includes(6))
  assert.ok(!session.fieldNumbers.includes(0))
  assert.equal(new Set(session.fieldNumbers).size, session.fieldNumbers.length)
})

test('rejects invalid chronology, coordinates, and empty activities', () => {
  assert.throws(() => encodeFit({ samples: [] }), /non-empty array/)
  assert.throws(() => encodeFit({ samples: [{ timestamp: timestamp(0) }, { timestamp: timestamp(-1) }] }), /chronological/)
  assert.throws(() => encodeFit({ samples: [{ timestamp: timestamp(0), latitude: 91, longitude: 0 }] }), /coordinates/)
})
