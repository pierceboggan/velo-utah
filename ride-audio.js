import {birdHabitat,defaultSoundSettings,rideMix} from './ride-audio-mix.js'
import {canopySound,roadSound} from './ride-audio-scene.js'

const between = (min,max) => min+Math.random()*(max-min)
const clampPan = value => Math.max(-1,Math.min(1,value))

function noiseBuffer(ctx) {
  const buffer = ctx.createBuffer(1,ctx.sampleRate*5,ctx.sampleRate)
  const data = buffer.getChannelData(0)
  for (let i=0;i<data.length;i++) data[i] = between(-1,1)
  return buffer
}

function ticks(ctx,hz,decay) {
  const buffer = ctx.createBuffer(1,Math.round(ctx.sampleRate/hz)*8,ctx.sampleRate)
  const data = buffer.getChannelData(0), period = data.length/8
  for (let tick=0;tick<8;tick++) {
    const level = between(.65,1), pitch = between(1600,2200)
    for (let i=0;i<period && i<decay*5*ctx.sampleRate;i++) {
      const t = i/ctx.sampleRate
      data[tick*period+i] = level*Math.exp(-t/decay)*(.6*between(-1,1)+.4*Math.sin(2*Math.PI*pitch*t))
    }
  }
  return buffer
}

function makeGraph(ctx) {
  const gainNode = destination => {
    const node = ctx.createGain()
    node.gain.value = 0
    node.connect(destination)
    return node
  }
  const master = gainNode(ctx.destination), bike = gainNode(master), ambience = gainNode(master)
  const noise = noiseBuffer(ctx)
  function layer(bus,buffer,type,hz,spatial = false) {
    const source = ctx.createBufferSource(), filter = ctx.createBiquadFilter(), level = gainNode(bus)
    source.buffer = buffer
    source.loop = true
    filter.type = type
    filter.frequency.value = hz
    filter.Q.value = .65
    source.connect(filter)
    const panner = spatial ? ctx.createStereoPanner() : undefined
    if (panner) {
      filter.connect(panner)
      panner.connect(level)
    } else filter.connect(level)
    source.start(0,buffer===noise ? between(0,buffer.duration) : 0)
    return {gain:level.gain,hz:filter.frequency,rate:source.playbackRate,panner}
  }
  const car = layer(ambience,noise,'bandpass',380,true)
  const engine = ctx.createOscillator(), engineLevel = ctx.createGain()
  engine.type = 'triangle'
  engine.frequency.value = 83
  engineLevel.gain.value = .12
  engine.connect(engineLevel).connect(car.panner)
  engine.start()
  return {master:master.gain,bike:bike.gain,ambience,
    wind:layer(ambience,noise,'lowpass',700),
    tire:layer(bike,noise,'bandpass',400),
    grit:layer(bike,noise,'bandpass',1250),
    chain:layer(bike,ticks(ctx,32,.003),'bandpass',1550),
    hub:layer(bike,ticks(ctx,20,.0015),'highpass',850),
    aspen:layer(ambience,noise,'bandpass',1250,true),
    conifer:layer(ambience,noise,'lowpass',650,true),car,engineHz:engine.frequency}
}

function chirp(ctx,destination,now,habitat,pan) {
  const panner = ctx.createStereoPanner()
  panner.pan.value = pan
  panner.connect(destination)
  const notes = Math.random()<.5 ? 2 : 3
  const pitch = habitat.pitch*between(.85,1.15), voices = []
  for (let i=0;i<notes;i++) {
    const start = now+.16*i, end = start+between(.07,.12)
    const oscillator = ctx.createOscillator(), envelope = ctx.createGain()
    oscillator.frequency.setValueAtTime(pitch*between(.85,1),start)
    oscillator.frequency.exponentialRampToValueAtTime(pitch*1.35,start+.025)
    oscillator.frequency.exponentialRampToValueAtTime(pitch*.92,end)
    envelope.gain.setValueAtTime(0,start)
    envelope.gain.linearRampToValueAtTime(.043,start+.025)
    envelope.gain.exponentialRampToValueAtTime(.001,end)
    envelope.gain.linearRampToValueAtTime(0,end+.018)
    oscillator.connect(envelope).connect(panner)
    oscillator.start(start)
    oscillator.stop(end+.02)
    voices.push(oscillator)
    oscillator.onended = () => {
      oscillator.disconnect()
      envelope.disconnect()
      if (i===notes-1) panner.disconnect()
    }
  }
  return {end:now+.5,stop:time => voices.forEach(voice => voice.stop(time))}
}

export function rideAudio(onError) {
  let ctx, graph, active = false, settings = defaultSoundSettings, suspendTimer
  let course, roadAt, nextUpdate = 0, bird, car, nextBird = 0, nextCar = 0
  const targets = new WeakMap()
  function smooth(param,value,time=.14) {
    if (targets.get(param) === value) return
    targets.set(param,value)
    param.setTargetAtTime(value,ctx.currentTime,time)
  }

  function silence() {
    if (!graph) return
    smooth(graph.master,0,.035)
    smooth(graph.car.gain,0,.035)
    bird?.stop(ctx.currentTime+.04)
    bird = car = undefined
    clearTimeout(suspendTimer)
    suspendTimer = setTimeout(() => {
      if ((!active || settings.muted) && ctx.state === 'running') ctx.suspend().catch(onError)
    },180)
  }

  function start() {
    active = true
    if (settings.muted) return
    clearTimeout(suspendTimer)
    try {
      if (!ctx) {
        const Audio = globalThis.AudioContext ?? globalThis.webkitAudioContext
        if (!Audio) throw Error('This browser does not support Web Audio.')
        ctx = new Audio()
      }
      if (!graph) graph = makeGraph(ctx)
      if (ctx.state !== 'running') ctx.resume().then(() => {
        if (!active || settings.muted) silence()
      }).catch(onError)
      nextUpdate = 0
      nextBird = ctx.currentTime+between(7,17)
      nextCar = ctx.currentTime+between(4,9)
    } catch (error) {
      onError(error)
    }
  }

  function configure(value,gesture = false) {
    const wasMuted = settings.muted
    settings = value
    if (settings.muted && !wasMuted) silence()
    if (wasMuted && !settings.muted && active && gesture) start()
  }

  function update(track,d,point,{speed,cadence,watts,lighting},crowns) {
    if (!active || settings.muted || !graph || ctx.state!=='running') return
    const now = ctx.currentTime
    if (now<nextUpdate) return
    nextUpdate = now+.085
    if (track!==course) {
      course = track
      roadAt = roadSound(track)
    }
    const a = track.at(Math.max(0,d-5)), b = track.at(Math.min(track.length,d+5))
    const length = Math.hypot(b.x-a.x,b.z-a.z) || 1
    const forward = {x:(b.x-a.x)/length,z:(b.z-a.z)/length}
    const {surface,highway} = roadAt(point,forward)
    const canopy = canopySound(point,forward,crowns())
    if (bird && now>=bird.end) bird = undefined
    if (car && now>=car.start+5) car = undefined
    if (now>=nextCar && highway && !bird) {
      const direction = Math.random()<.78 ? -1 : 1
      const sign = (highway.dx*forward.x+highway.dz*forward.z<0 ? -1 : 1)*direction
      car = {...highway,dx:highway.dx*sign,dz:highway.dz*sign,start:now}
      // Place traffic to the left when the mapped centerline runs under the rider.
      if (highway.distance<8) {
        car.x += forward.z*5
        car.z -= forward.x*5
      }
      nextCar = now+between(24,52)
    }
    if (now>=nextBird && !car) {
      const habitat = birdHabitat(point.y,lighting,Math.max(canopy.aspen,canopy.conifer))
      if (Math.random()<habitat.activity) {
        const side = canopy.aspen>=canopy.conifer ? canopy.aspenPan : canopy.coniferPan
        bird = chirp(ctx,graph.ambience,now,habitat,clampPan(side+between(-.6,.6)))
      }
      nextBird = now+between(9,24)
    }
    let pass = 0
    if (car) {
      const t = now-car.start, along = (t-2.5)*29
      const x = car.x+car.dx*along-point.x, z = car.z+car.dz*along-point.z
      const distance = Math.hypot(x,z)
      pass = Math.sin(Math.PI*t/5)**2/(1+(distance/24)**2)
      const shift = Math.tanh((2.5-t)*1.8)
      smooth(graph.car.panner.pan,clampPan((forward.x*z-forward.z*x)/Math.max(1,distance)),.09)
      smooth(graph.car.hz,385+115*shift,.12)
      smooth(graph.engineHz,83+13*shift,.12)
    }
    smooth(graph.car.gain,.26*pass,.11)
    const breeze = .85+.08*Math.sin(now*.63)+.07*Math.sin(now*1.11)
    const mix = rideMix({speed,cadence,watts,surface,aspen:canopy.aspen*breeze,
      conifer:canopy.conifer*breeze,accent:Math.max(pass,bird ? .38 : 0)},settings)
    for (const layer of ['wind','tire','grit','chain','hub','aspen','conifer'])
      smooth(graph[layer].gain,mix[layer],layer==='aspen' || layer==='conifer' ? .42 : .14)
    smooth(graph.master,mix.master)
    smooth(graph.bike,mix.bike)
    smooth(graph.ambience.gain,mix.ambience)
    smooth(graph.wind.hz,mix.windHz)
    smooth(graph.tire.hz,mix.tireHz)
    smooth(graph.hub.rate,mix.hubRate)
    smooth(graph.chain.rate,mix.chainRate)
    smooth(graph.aspen.panner.pan,canopy.aspenPan,.42)
    smooth(graph.conifer.panner.pan,canopy.coniferPan,.42)
  }

  return {start,configure,update,stop() { active = false; silence() }}
}
