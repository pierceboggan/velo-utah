const unit = value => Math.max(0,Math.min(1,value))

export const soundSettingsKey = 'velo-utah:sound'
export const defaultSoundSettings = {volume:.45,balance:.5,muted:false}

export function soundSettings(saved) {
  const {volume,balance,muted} = saved ?? {}
  return {
    volume:Number.isFinite(volume) ? unit(volume) : defaultSoundSettings.volume,
    balance:Number.isFinite(balance) ? unit(balance) : defaultSoundSettings.balance,
    muted:muted === true
  }
}

const tires = {
  asphalt:{gain:.085,hz:320,grit:.012},
  chipseal:{gain:.115,hz:460,grit:.034},
  gravel:{gain:.13,hz:540,grit:.065}
}

export function rideMix({speed,cadence,watts,surface,aspen,conifer,accent},settings) {
  const pace = unit(speed/20), roll = unit(speed/11)
  const pedal = unit((cadence ?? (watts>0 ? 80 : 0))/110)
  const coasting = speed>.7 && (cadence === undefined ? !(watts>0) : cadence<8)
  const tire = tires[surface] ?? tires.asphalt
  const ambience = Math.min(1,2*settings.balance), duck = 1-.35*unit(accent)*ambience
  return {
    master:settings.muted ? 0 : .72*settings.volume**1.5,
    bike:Math.min(1,2*(1-settings.balance)),
    ambience,
    wind:.19*pace**1.4*duck,
    windHz:370+950*pace,
    tire:tire.gain*roll*duck,
    tireHz:tire.hz+120*roll,
    grit:tire.grit*roll**1.6*duck,
    chain:(coasting ? 0 : .069*pedal)*(1+.2*unit(watts/300)),
    chainRate:.45+1.6*pedal,
    hub:coasting ? .12*roll**.65 : 0,
    hubRate:.32+2.35*pace,
    aspen:.074*aspen*(.6+.4*pace)*duck,
    conifer:.084*conifer*(.6+.4*pace)*duck
  }
}

const daylight = {dawn:1,golden:.7,midday:.45,dusk:.2}

export function birdHabitat(elevation,lighting,canopy) {
  const alpine = unit((elevation-2450)/550)
  return {
    activity:(daylight[lighting] ?? daylight.golden)*(1-.55*alpine)*(.55+.45*canopy),
    pitch:1900+1300*alpine
  }
}
