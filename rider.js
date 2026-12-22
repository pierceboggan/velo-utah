import * as T from 'three'
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js'
import {garageDefaults,normalizeGarage} from './garage-settings.js'
import {wheelRadius} from './rider-motion.js'

const v = (x,y,z) => new T.Vector3(x,y,z)
const up = v(0,1,0), forward = v(0,0,-1), axial = v(1,0,0)
const {PI,sin,cos} = Math
const skinTones = {light:'#e5b492',medium:'#b67a55',deep:'#75452f'}
const rear = v(0,wheelRadius,.515), front = v(0,wheelRadius,-.505)
const crank = v(0,.278,.104), saddle = v(0,.907,.268)
const headTop = v(0,.865,-.384), headBottom = v(0,.728,-.419)
const crankLength = .17

function align(mesh,a,b,delta) {
  delta.subVectors(b,a)
  mesh.position.lerpVectors(a,b,.5)
  mesh.scale.y = delta.length()
  mesh.quaternion.setFromUnitVectors(up,delta.normalize())
}

// Two fixed-length bones, bending toward the projected pole.
function joint(out,a,b,first,second,pole,axis,bend) {
  axis.subVectors(b,a).normalize()
  const d = T.MathUtils.clamp(a.distanceTo(b),Math.abs(first-second)+.0001,first+second-.0001)
  const along = (first*first-second*second+d*d)/(2*d)
  bend.copy(pole).addScaledVector(axis,-pole.dot(axis)).normalize()
  return out.copy(a).addScaledVector(axis,along).addScaledVector(bend,Math.sqrt(Math.max(0,first*first-along*along)))
}

export function createRider({opacity = 1} = {}) {
  const body = new T.Group(), bike = new T.Group()
  body.add(bike)
  const materials = {}
  function material(name,color,roughness = .68,metalness = 0) {
    materials[name] = new T.MeshStandardMaterial({
      color,roughness,metalness,transparent:opacity < 1,opacity,depthWrite:opacity === 1
    })
  }
  for (const [name,color,roughness,metalness] of [
    ['paint',garageDefaults.paint,.34,.2],['rubber','#171c23'],['rim','#27303b',.42,.25],
    ['metal','#909da9',.44,.44],['carbon','#222a34'],['tape',garageDefaults.tape],
    ['jersey',garageDefaults.jersey],['bib',garageDefaults.bib],['trim',garageDefaults.jersey],
    ['skin',skinTones.medium],['helmet',garageDefaults.helmet,.42],['lens','#233748',.18,.25],
    ['socks',garageDefaults.socks],['shoes',garageDefaults.shoes],['badge','#d8e4e6']
  ]) material(name,color,roughness,metalness)

  const sphere = new T.SphereGeometry(1,16,12)
  const segments = new Map(), delta = v()
  function tubeGeometry(r1,r2,sides = 10) {
    const key = `${r1}/${r2}/${sides}`
    if (!segments.has(key)) segments.set(key,new T.CylinderGeometry(r2,r1,1,sides))
    return segments.get(key)
  }
  function mesh(parent,geometry,mat,shadow = false) {
    const part = new T.Mesh(geometry,materials[mat])
    part.castShadow = shadow && opacity === 1
    parent.add(part)
    return part
  }
  function tube(parent,a,b,r1,mat,r2 = r1,shadow = false) {
    const part = mesh(parent,tubeGeometry(r1,r2),mat,shadow)
    align(part,a,b,delta)
    return part
  }
  function oval(parent,mat,p,x,y,z,tilt = 0) {
    const part = mesh(parent,sphere,mat)
    part.position.copy(p)
    part.scale.set(x,y,z)
    part.rotation.x = tilt
    return part
  }
  function ring(parent,mat,p,r,t,segments = 40,shadow = false) {
    const part = mesh(parent,new T.TorusGeometry(r,t,8,segments),mat,shadow)
    part.position.copy(p)
    part.rotation.y = PI/2
    return part
  }
  function batch(group) {
    const groups = new Map()
    for (const part of [...group.children]) {
      part.updateMatrix()
      if (!groups.has(part.material)) groups.set(part.material,[])
      groups.get(part.material).push(part)
    }
    for (const [mat,parts] of groups) {
      if (parts.length === 1) continue
      const inputs = parts.map(part => part.geometry.clone().applyMatrix4(part.matrix))
      const combined = new T.Mesh(mergeGeometries(inputs),mat)
      combined.castShadow = parts.some(part => part.castShadow)
      group.add(combined)
      group.remove(...parts)
      inputs.forEach(geometry => geometry.dispose())
    }
  }
  function group(parent,position) {
    const child = new T.Group()
    if (position) child.position.copy(position)
    parent.add(child)
    return child
  }

  const wheels = [rear,front].map((at,index) => {
    const wheel = group(bike,at)
    ring(wheel,'rubber',v(),.326,.014,48,true)
    const rims = ['shallow','deep'].map(style => {
      const depth = style === 'deep' ? .054 : .023
      const rim = mesh(wheel,new T.RingGeometry(.318-depth,.318,48),'rim')
      rim.rotation.y = PI/2
      // The matching disc faces on each side leave an open center for the spokes.
      rim.position.x = .011
      const other = rim.clone()
      rim.rotation.y = -PI/2
      rim.position.x = -.011
      other.position.x = .011
      const set = group(wheel)
      set.add(rim,other)
      ring(set,'rim',v(),.318-depth,.010,48)
      batch(set)
      return set
    })
    const hardware = group(wheel)
    tube(hardware,v(-.052,0,0),v(.052,0,0),.019,'metal')
    ring(hardware,'metal',v(-.049,0,0),.057,.005,24)
    tube(hardware,v(-.053,0,0),v(-.047,0,0),.047,'carbon')
    if (!index) {
      for (let i=0;i<4;i++) {
        const x = .044+i*.006
        tube(hardware,v(x,0,0),v(x+.003,0,0),.037-i*.003,'metal')
      }
    }
    batch(hardware)
    const spokes = [10,20].map(count => {
      const detail = group(wheel)
      for (let i=0;i<count;i++) {
        const a = i*2*PI/count, side = i%2 ? 1 : -1
        tube(detail,v(side*.038,.017*sin(a+side),.017*cos(a+side)),
          v(0,.306*sin(a),.306*cos(a)),.00125,'metal')
      }
      batch(detail)
      return detail
    })
    const marks = group(wheel)
    const decal = mesh(marks,new T.BoxGeometry(.002,.003,.055),'badge')
    decal.position.set(.014,.319,0)
    const opposite = decal.clone()
    opposite.position.set(-.014,-.319,0)
    marks.add(opposite)
    batch(marks)
    return {wheel,rims,spokes,marks}
  })

  const frames = ['endurance','aero'].map(style => {
    const aero = style === 'aero', frame = group(bike)
    const seat = v(0,aero?.722:.78,aero?.223:.24)
    const top = tube(frame,seat,headTop,aero?.033:.019,'paint',aero?.042:.025,true)
    const down = tube(frame,crank,headBottom,aero?.057:.032,'paint',aero?.037:.029,true)
    const seatTube = tube(frame,crank,v(0,seat.y+.045,seat.z+.012),aero?.042:.027,'paint',aero?.034:.024,true)
    if (aero) { top.scale.x = .61; down.scale.x = .64; seatTube.scale.x = .66 }
    tube(frame,headBottom,headTop,aero?.048:.039,'paint',.035,true)
    tube(frame,seat,saddle,aero?.025:.014,'carbon')
    for (const side of [-1,1]) {
      const dropout = v(side*.053,rear.y,rear.z), tip = v(side*.05,front.y,front.z)
      const crown = v(side*.031,.699,-.425)
      const fork = tube(frame,tip,crown,aero?.025:.018,'paint',aero?.031:.022,true)
      if (aero) fork.scale.x = .64
      tube(frame,v(side*.036,crank.y,crank.z),dropout,.018,'paint',.012,true)
      tube(frame,v(side*.014,seat.y-(aero?.094:0),seat.z),dropout,aero?.017:.012,'paint',.009,true)
    }
    batch(frame)
    return frame
  })

  const fittings = group(bike)
  const barCenter = v(0,.909,-.495)
  tube(fittings,headTop,v(0,.924,-.403),.019,'carbon')
  tube(fittings,v(0,.924,-.403),barCenter,.018,'carbon')
  tube(fittings,v(-.119,.909,-.495),v(.119,.909,-.495),.014,'carbon')
  const grips = [-1,1].map(side => {
    const x = side*.202
    const path = new T.CatmullRomCurve3([
      v(side*.115,.909,-.495),v(x,.910,-.514),v(x,.904,-.58),
      v(x,.846,-.608),v(x,.792,-.555),v(x,.797,-.476)
    ])
    mesh(fittings,new T.TubeGeometry(path,15,.013,8,false),'tape')
    oval(fittings,'carbon',v(x,.915,-.578),.023,.022,.038)
    tube(fittings,v(x,.907,-.605),v(x,.842,-.62),.008,'metal',.006)
    return v(x,.939,-.571)
  })
  oval(fittings,'carbon',saddle,.075,.023,.132)
  oval(fittings,'carbon',v(0,saddle.y,saddle.z-.086),.038,.017,.089)
  tube(fittings,v(-.084,crank.y,crank.z),v(.087,crank.y,crank.z),.029,'metal')
  const derailleur = v(.068,.214,.532)
  tube(fittings,v(.06,rear.y,rear.z),derailleur,.018,'carbon')
  ring(fittings,'metal',derailleur,.019,.004,16)
  tube(fittings,v(.068,.368,.52),v(.087,.376,.105),.0035,'metal')
  tube(fittings,derailleur,v(.087,.187,.105),.0035,'metal')
  batch(fittings)
  const spindle = group(bike,crank)
  tube(spindle,v(.084,0,0),v(.090,0,0),.092,'carbon')
  ring(spindle,'metal',v(.091,0,0),.094,.004,32)
  const web = group(spindle)
  for (let i=0;i<5;i++) {
    const a = i*2*PI/5
    tube(web,v(.094,.026*cos(a),.026*sin(a)),v(.094,.088*cos(a+.25),.088*sin(a+.25)),.005,'metal')
  }
  batch(web)

  const torso = group(bike)
  const pelvis = oval(torso,'bib',v(0,.043,0),.151,.123,.119,-.24)
  pelvis.castShadow = true
  const jersey = oval(torso,'jersey',v(0,.247,-.115),.182,.245,.116,-.62)
  jersey.castShadow = true
  oval(torso,'jersey',v(0,.374,-.202),.201,.113,.108,-.49)
  const stripe = oval(torso,'trim',v(0,.241,-.102),.181,.072,.118,-.62)
  const gradient = group(torso)
  for (const [y,z,x] of [[.147,-.046,.151],[.175,-.062,.164],[.204,-.079,.176]])
    oval(gradient,'trim',v(0,y,z),x,.036,.115,-.62)
  batch(gradient)
  oval(torso,'skin',v(0,.448,-.277),.048,.079,.049,-.34)
  const details = group(torso)
  for (const side of [-1,1]) {
    const pocket = oval(details,'jersey',v(side*.071,.136,.021),.058,.061,.018,-.53)
    pocket.scale.z *= 1.15
    tube(details,v(side*.119,.165,.027),v(side*.028,.166,.035),.003,'trim')
  }
  batch(details)
  const head = group(torso,v(0,.484,-.318))
  oval(head,'skin',v(0,.054,-.02),.085,.106,.094,-.17)
  oval(head,'skin',v(0,.018,-.053),.069,.063,.071,-.22)
  oval(head,'skin',v(0,.042,-.108),.024,.029,.026,-.16)
  for (const side of [-1,1]) oval(head,'skin',v(side*.083,.053,.001),.016,.028,.019)
  const helmet = oval(head,'helmet',v(0,.122,.009),.104,.070,.139,-.04)
  helmet.castShadow = true
  oval(head,'rubber',v(0,.099,-.003),.102,.044,.124)
  const headDetails = group(head)
  for (const side of [-1,1]) {
    oval(headDetails,'lens',v(side*.042,.075,-.104),.050,.024,.021,-.08)
    tube(headDetails,v(side*.085,.075,-.096),v(side*.087,.072,.015),.004,'lens')
    tube(headDetails,v(side*.087,.084,.013),v(side*.071,.011,-.014),.003,'rubber')
  }
  for (const x of [-.058,0,.058])
    oval(headDetails,'rubber',v(x,x ? .171 : .187,.018),.011,.008,.072)
  batch(headDetails)

  const arms = grips.map((hand,i) => {
    const side = i ? 1 : -1, shoulder = v(side*.161,.37,-.195)
    const sleeve = tube(bike,v(),up,.060,'jersey',.044,true)
    const upper = tube(bike,v(),up,.040,'skin',.034)
    const lower = tube(bike,v(),up,.037,'skin',.024,true)
    oval(bike,'bib',hand.clone().add(v(0,-.013,.002)),.026,.022,.042)
    return {shoulder,hand,sleeve,upper,lower,pole:v(side*.62,-1,.22)}
  })
  const legs = [-1,1].map(side => {
    const x = side*.109
    const hip = v(side*.084,.05,.007)
    const thigh = tube(bike,v(),up,.075,'bib',.051,true)
    const upperKnee = tube(bike,v(),up,.050,'skin',.043)
    const shin = tube(bike,v(),up,.046,'skin',.029,true)
    const sock = tube(bike,v(),up,.034,'socks',.031)
    const shoe = group(bike)
    oval(shoe,'shoes',v(0,.034,-.059),.052,.035,.120,-.08)
    oval(shoe,'rubber',v(0,.013,-.064),.052,.013,.121,-.03)
    tube(shoe,v(-.031,.057,-.04),v(.031,.057,-.04),.004,'badge')
    const pedal = mesh(shoe,new T.BoxGeometry(.096,.013,.066),'carbon')
    pedal.position.set(0,.006,0)
    batch(shoe)
    const crankArm = tube(bike,v(),up,.012,'metal',.010)
    return {x,side,hip,thigh,upperKnee,shin,sock,shoe,crankArm,pole:v(side*.12,0,-1)}
  })

  const a = v(), b = v(), c = v(), d = v(), axis = v(), bend = v()
  function pose(phase,roll,stand = 0,look = 0,turn = 0,effort = 0,grade = 0) {
    const bank = T.MathUtils.clamp(-turn*.52,-.26,.26)
    bike.rotation.z = bank+(.012*effort+.032*stand)*sin(phase)
    torso.position.set((.012+.027*stand)*effort*sin(phase),saddle.y+.067+.080*stand+
      .008*stand*cos(phase*2),saddle.z-.025-.143*stand)
    torso.rotation.set(-.12*stand-T.MathUtils.clamp(grade,-20,20)*.002,
      .038*stand*sin(phase),bank*.48-.04*stand*sin(phase))
    torso.updateMatrix()
    head.rotation.set(.045*cos(look)-.055*stand,
      T.MathUtils.clamp(turn*2,-.26,.26)+.065*sin(look),-.035*sin(look))
    spindle.rotation.x = -phase
    for (const {wheel} of wheels) wheel.rotation.x = roll

    for (const {shoulder,hand,sleeve,upper,lower,pole} of arms) {
      a.copy(shoulder).applyMatrix4(torso.matrix)
      joint(b,a,hand,.290,.277,pole,axis,bend)
      c.copy(a).lerp(b,.63)
      align(sleeve,a,c,delta)
      align(upper,c,b,delta)
      align(lower,b,hand,delta)
    }
    for (const leg of legs) {
      const angle = phase+(leg.side === 1 ? 0 : PI)
      a.copy(leg.hip).applyMatrix4(torso.matrix)
      d.set(leg.x,crank.y+crankLength*cos(angle),crank.z-crankLength*sin(angle))
      leg.shoe.position.copy(d)
      leg.shoe.rotation.x = .13+.24*sin(angle)-.10*stand
      c.set(0,.068,.015).applyAxisAngle(axial,leg.shoe.rotation.x).add(d)
      joint(b,a,c,.455,.490,leg.pole,axis,bend)
      align(leg.shin,b,c,delta)
      align(leg.sock,d.copy(c).lerp(b,.26),c,delta)
      align(leg.thigh,a,d.copy(a).lerp(b,.84),delta)
      align(leg.upperKnee,d,b,delta)
      d.set(leg.x,crank.y+crankLength*cos(angle),crank.z-crankLength*sin(angle))
      align(leg.crankArm,c.set(leg.x,crank.y,crank.z),d,delta)
    }
  }
  function appearance(value) {
    const style = normalizeGarage(value)
    for (const name of ['paint','tape','jersey','bib','helmet','socks','shoes'])
      materials[name].color.set(style[name])
    materials.skin.color.set(skinTones[style.skin])
    materials.trim.color.copy(materials.jersey.color).lerp(new T.Color('#fff4d8'),style.pattern === 'gradient' ? .29 : .78)
    frames.forEach((choice,i) => choice.visible = i === Number(style.frame === 'aero'))
    for (const {rims} of wheels) rims.forEach((choice,i) => choice.visible = i === Number(style.wheels === 'deep'))
    stripe.visible = style.pattern === 'stripe'
    gradient.visible = style.pattern === 'gradient'
  }
  function quality({riderDetail}) {
    for (const {spokes,marks} of wheels) {
      spokes[0].visible = riderDetail === 0
      spokes[1].visible = riderDetail > 0
      marks.visible = riderDetail === 2
    }
    details.visible = riderDetail > 0
    headDetails.children.forEach(part => { part.castShadow = riderDetail === 2 })
  }
  appearance(garageDefaults)
  pose(.75,0)
  return {body,pose,appearance,quality}
}
