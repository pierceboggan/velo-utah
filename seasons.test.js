import {strict as assert} from 'node:assert'
import {test} from 'node:test'
import {resolveSeason,seasonSelection,seasonUniforms,seasonalSun,weatherFor} from './seasons.js'

test('auto follows Park City calendar boundaries and ignores invalid stored options', () => {
  for (const [date,expected] of [
    ['2026-04-15T12:00Z','winter'],['2026-04-16T12:00Z','early-snow'],
    ['2026-06-01T12:00Z','summer'],['2026-09-01T05:59Z','summer'],['2026-09-01T06:00Z','early-fall'],
    ['2026-09-20T12:00Z','peak-fall'],['2026-10-16T12:00Z','early-snow'],['2026-12-01T12:00Z','winter']
  ]) {
    assert.equal(resolveSeason(null,new Date(date)).name,expected)
  }
  assert.equal(seasonSelection('constructor'),'auto')
  assert.equal(resolveSeason('peak-fall',new Date('2026-12-21')).name,'peak-fall')
})

test('midday follows the selected season while auto tracks the actual date', () => {
  const june = new Date('2026-06-21T18:00Z'), december = new Date('2026-12-21T18:00Z')
  const midday = season => seasonalSun(season,'midday',165,62)[1]
  assert.ok(midday(resolveSeason('auto',june))>70)
  assert.ok(midday(resolveSeason('auto',december))<28)
  assert.equal(midday(resolveSeason('summer',december)),midday(resolveSeason('auto',june)))
  assert.notEqual(midday(resolveSeason('auto',new Date('2026-09-04T18:00Z'))),
    midday(resolveSeason('auto',new Date('2026-09-16T18:00Z'))))
})

test('switches live terrain and foliage uniforms in place, including the return to summer', () => {
  const {uniforms,set} = seasonUniforms()
  const snow = uniforms.seasonSnow.value
  set(resolveSeason('early-snow'))
  const firstSnowLine = snow[0]
  assert.ok(snow[1]>0)
  assert.ok(uniforms.seasonLeaves.value[0]>0)
  set(resolveSeason('winter'))
  assert.equal(uniforms.seasonSnow.value,snow)
  assert.ok(snow[0]<firstSnowLine && snow[2]>.5)
  assert.equal(uniforms.seasonLeaves.value[0],0)
  set(resolveSeason('summer'))
  assert.equal(snow[1],0)
  assert.equal(snow[2],0)
  assert.deepEqual([...uniforms.seasonLeaves.value],[1,1])
})

test('weather is opt-in and follows season and time of day', () => {
  const summer = resolveSeason('summer'), winter = resolveSeason('winter')
  assert.equal(weatherFor(summer,false,'midday'),'clear')
  assert.equal(weatherFor(summer,true,'midday'),'storm')
  assert.equal(weatherFor(summer,true,'dawn'),'clear')
  assert.equal(weatherFor(winter,true,'golden'),'snow')
  assert.equal(weatherFor(resolveSeason('peak-fall'),true,'midday'),'clear')
})
