import test from 'node:test'
import assert from 'node:assert/strict'
import {createGarage,garageDefaults,garageKey} from './garage-settings.js'

function storage(initial) {
  const entries = new Map(initial === undefined ? [] : [[garageKey,initial]])
  return {
    getItem:key => entries.get(key) ?? null,
    setItem:(key,value) => entries.set(key,value)
  }
}

test('garage saves only on confirmation and restores saved options', () => {
  const local = storage()
  const garage = createGarage(local)
  garage.edit({frame:'aero',jersey:'#AC209E',skin:'deep'})
  assert.equal(local.getItem(garageKey),null)
  garage.save()
  assert.deepEqual(createGarage(local).draft,{...garageDefaults,frame:'aero',jersey:'#ac209e',skin:'deep'})
  garage.edit({wheels:'deep'})
  garage.reset()
  assert.deepEqual(garage.draft,garageDefaults)
  garage.cancel()
  assert.equal(garage.draft.frame,'aero')
  assert.equal(garage.draft.wheels,'shallow')
  garage.reset()
  garage.save()
  assert.deepEqual(createGarage(local).draft,garageDefaults)
})

test('garage recovers from malformed data and preserves valid fields of partial data', () => {
  assert.deepEqual(createGarage(storage('{')).draft,garageDefaults)
  assert.deepEqual(createGarage(storage('null')).draft,garageDefaults)
  const saved = storage(JSON.stringify({frame:'unknown',paint:'#ffeeaa',skin:'deep',tape:17,weight:123}))
  assert.deepEqual(createGarage(saved).draft,{...garageDefaults,paint:'#ffeeaa',skin:'deep'})
})

test('failed save leaves the confirmed look intact and the draft available for retry', () => {
  const local = storage(JSON.stringify({frame:'aero'}))
  const garage = createGarage({...local,setItem() { throw new Error('Storage full') }})
  garage.edit({frame:'endurance'})
  assert.throws(() => garage.save(),/Storage full/)
  assert.equal(garage.draft.frame,'endurance')
  garage.cancel()
  assert.equal(garage.draft.frame,'aero')
  assert.equal(createGarage(local).draft.frame,'aero')
})
