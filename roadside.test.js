import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mapRoadside,normalizeRoadside} from './roadside-data.js'
import {mappedRoadside,inferredRoadside} from './roadside-placement.js'

const track = {
  length:120,
  at:d => ({x:d,z:0}),
  project:(lon,lat) => ({x:lon,z:lat})
}

test('capture retains relevant tags, geometry and unique OSM IDs',() => {
  const rail = {type:'way',id:10,tags:{barrier:'guard_rail',name:'Rail',unused:'x'},
    geometry:[{lon:0,lat:5},{lon:8,lat:5}]}
  const sign = {type:'node',id:10,lon:12,lat:5,tags:{traffic_sign:'US:W1-2'}}
  const road = {type:'way',id:11,tags:{highway:'secondary',lanes:'2',width:'7',surface:'asphalt',bridge:'yes'},
    geometry:[{lon:0,lat:0},{lon:10,lat:0}]}
  const highway = {...road,id:12,tags:{highway:'primary',ref:'SR 224'}}
  const result = normalizeRoadside([rail,sign,road,highway,rail])
  assert.equal(result.length,4)
  assert.deepEqual(result.find(x => x.type==='way' && x.id===10).tags,{barrier:'guard_rail',name:'Rail'})
  assert.deepEqual(result.find(x => x.id===11).kinds,['road'])
  assert.equal(result.find(x => x.id===12).tags.ref,'SR 224')
  assert.throws(() => normalizeRoadside([{type:'node',id:4,lat:0,tags:{traffic_sign:'yes'}}]),/Invalid OSM geometry/)
})

test('capture classifies and retains the OSM culvert tag',() => {
  const road = {type:'way',id:20,tags:{highway:'secondary',culvert:'yes'},geometry:[{lon:0,lat:0},{lon:1,lat:0}]}
  const stream = {type:'way',id:21,tags:{waterway:'stream',tunnel:'culvert'},geometry:[{lon:0,lat:1},{lon:0,lat:-1}]}
  const [a,b] = normalizeRoadside([road,stream])
  assert.deepEqual(a.kinds,['road','culvert'])
  assert.equal(a.tags.culvert,'yes')
  assert.deepEqual(b.kinds,['culvert'])
  assert.deepEqual(normalizeRoadside([{...road,tags:{highway:'track',culvert:'no'}}])[0].kinds,['road'])
})

test('capture resolves full way geometry and rejects incomplete map responses',() => {
  const way = {type:'way',id:10,nodes:[1,2],tags:{barrier:'guard_rail'}}
  const nodes = [{type:'node',id:1,lon:-111,lat:40},{type:'node',id:2,lon:-111,lat:41}]
  const [rail] = normalizeRoadside(mapRoadside({version:'0.6',elements:[way,...nodes]}))
  assert.deepEqual(rail.geometry,[[-111,40],[-111,41]])
  assert.throws(() => mapRoadside({version:'0.6',elements:[way,nodes[0]]}),/Missing OSM node\/2/)
  assert.throws(() => mapRoadside({version:'0.6',elements:nodes,remark:'partial'}),/Incomplete/)
})

test('mapped features are clipped to the window and require lidar heights',() => {
  const features = normalizeRoadside([
    {type:'way',id:1,tags:{barrier:'guard_rail'},geometry:[{lon:0,lat:5},{lon:20,lat:5}]},
    {type:'node',id:2,lon:8,lat:6,tags:{traffic_sign:'stop'}},
    {type:'node',id:3,lon:90,lat:6,tags:{traffic_sign:'stop'}}
  ])
  const mapped = mappedRoadside(features,track,{x:10,z:0},12,(x) => x<12 ? 100 : undefined)
  assert.equal(mapped.rails.length,2)
  assert.equal(mapped.signs.length,1)
  assert.equal(mapped.signs[0].y,100)
  assert.ok(mapped.rails.every(rail => rail.mapped))
})

test('capture keeps chairlifts and power lines, and placement maps them',() => {
  const features = normalizeRoadside([
    {type:'way',id:30,tags:{aerialway:'chair_lift',name:'Ruby Express'},geometry:[{lon:0,lat:-20},{lon:0,lat:20}]},
    {type:'way',id:31,tags:{power:'minor_line'},geometry:[{lon:5,lat:-20},{lon:5,lat:20}]},
    {type:'node',id:32,lon:5,lat:-20,tags:{power:'pole'}},
    {type:'node',id:33,lon:9,lat:3,tags:{power:'pole'}},
    {type:'way',id:34,tags:{aerialway:'magic_carpet'},geometry:[{lon:0,lat:0},{lon:1,lat:0}]}
  ])
  assert.deepEqual(features.map(f => f.kinds),[['power'],['power'],['aerialway'],['power']])
  const mapped = mappedRoadside(features,track,{x:5,z:0},30,() => 100)
  assert.deepEqual(mapped.lines.map(l => l.kind).sort(),['aerialway','power'])
  assert.deepEqual(mapped.poles.map(p => [p.x,p.z]),[[9,3]])
})

test('tight bends get chevrons on the outside and one warning sign ahead',() => {
  const radius = 30, turn = 80
  const at = d => d<turn ? {x:0,y:2400,z:-d}
    : {x:radius-radius*Math.cos((d-turn)/radius),y:2400,z:-turn-radius*Math.sin((d-turn)/radius)}
  const bend = {length:200,at}
  const {signs,fence} = inferredRoadside(bend,100,100,() => 0,[])
  const chevrons = signs.filter(s => s.kind === 'chevron'), warnings = signs.filter(s => s.kind === 'curve')
  assert.ok(chevrons.length>3)
  assert.ok(chevrons.every(s => Math.hypot(s.x-radius,s.z+turn)>radius))
  assert.equal(warnings.length,1)
  assert.equal(fence.length,0)
  const summit = {length:200,at:d => ({...at(d),y:2950})}
  assert.equal(inferredRoadside(summit,100,100,() => 0,[]).signs.filter(s => s.kind === 'chevron').length,0)
})

test('inference requires sustained drop-offs and suppresses mapped overlap',() => {
  const ground = (x,z) => z>=9 ? 97 : 100
  const result = inferredRoadside(track,60,30,ground,[])
  assert.ok(result.rails.length>0)
  assert.ok(result.rails.every(rail => rail.a.z>0))
  assert.deepEqual(result,inferredRoadside(track,60,30,ground,[]))
  const suppressed = inferredRoadside(track,60,30,ground,[{a:{x:0,z:4.5},b:{x:120,z:4.5}}])
  assert.equal(suppressed.rails.length,0)
  const opposite = inferredRoadside(track,60,30,ground,[{a:{x:0,z:-3},b:{x:120,z:-3}}])
  assert.equal(opposite.rails.length,result.rails.length)
  assert.equal(inferredRoadside(track,60,30,(x,z) => z>=9 && x>=56 && x<=64 ? 97 : 100,[]).rails.length,0)
  assert.equal(inferredRoadside(track,60,30,() => 100,[]).rails.length,0)
  assert.equal(inferredRoadside(track,60,30,(x,z) => z>=9 ? undefined : 100,[]).rails.length,0)
  assert.equal(inferredRoadside(track,60,30,() => undefined,[]).poles.length,0)
})
