import test from 'node:test'
import assert from 'node:assert/strict'
import {seededRandom} from './road-surface.js'

test('road texture seeds produce stable independent random streams', () => {
  const sample = seed => Array.from({length:32},seededRandom(seed))
  assert.deepEqual(sample(42),sample(42))
  assert.notDeepEqual(sample(42),sample(43))
  assert.deepEqual(sample(0),sample(0))
  assert.ok(sample(42).every(value => value >= 0 && value < 1))
})
