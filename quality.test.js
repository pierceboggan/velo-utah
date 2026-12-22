import {test} from 'node:test'
import {strict as assert} from 'node:assert'
import {adaptiveQuality,qualities,qualitySelection} from './quality.js'

test('invalid saved quality uses auto', () => {
  assert.equal(qualitySelection('missing'),'auto')
  assert.equal(qualitySelection(null),'auto')
  assert.equal(qualitySelection('high'),'high')
})

test('auto adapts to sustained frames with hysteresis', () => {
  const auto = adaptiveQuality()
  for (let i=0;i<49;i++) auto.sample(40)
  assert.equal(auto.level,'medium')
  auto.sample(40)
  assert.equal(auto.level,'low')
  for (let i=0;i<251;i++) auto.sample(16)
  assert.equal(auto.level,'low')
  auto.sample(16)
  assert.equal(auto.level,'medium')
  const withSpikes = adaptiveQuality('high')
  for (let i=0;i<119;i++) withSpikes.sample(i%10 ? 16 : 200)
  assert.equal(withSpikes.level,'high')
})

test('reset discards a partial run of slow frames', () => {
  const auto = adaptiveQuality('high')
  for (let i=0;i<39;i++) auto.sample(50)
  auto.reset()
  auto.sample(50)
  assert.equal(auto.level,'high')
  for (let i=0;i<39;i++) auto.sample(50)
  assert.equal(auto.level,'medium')
})

test('procedural scenery reach shrinks at lower quality', () => {
  assert.ok(qualities.low.proceduralAhead < qualities.medium.proceduralAhead)
  assert.ok(qualities.medium.proceduralAhead < qualities.high.proceduralAhead)
})
