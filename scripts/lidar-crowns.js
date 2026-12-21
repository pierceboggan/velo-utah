const clamp = (x,lo=0,hi=1) => Math.min(hi,Math.max(lo,x))
const step = (x,lo,hi) => clamp((x-lo)/(hi-lo))

export function crownProfile() {
  return {
    count:0,bands:[0,0,0],radial:[0,0,0],outer:[0,0,0],quadrants:0,
    first:0,multiple:0,secondary:0,intensity:0,intensity2:0
  }
}

export function addReturn(profile,dx,dy,height,apex,crownRadius,number,returns,intensity) {
  const relative = height/apex
  if (relative<.2 || relative>1.3) return
  const band = relative<.48 ? 0 : relative<.75 ? 1 : 2
  const radius = Math.hypot(dx,dy)/crownRadius
  profile.count++
  profile.bands[band]++
  profile.radial[band] += radius
  if (radius>.65) profile.outer[band]++
  profile.quadrants |= 1<<((dx>=0 ? 1 : 0)+(dy>=0 ? 2 : 0))
  if (number===1) {
    profile.first++
    if (returns>1) profile.multiple++
    profile.intensity += intensity
    profile.intensity2 += intensity*intensity
  } else if (number>1) profile.secondary++
}

export function intensityRange(hist) {
  const total = hist.reduce((a,b) => a+b,0)
  const quantile = fraction => {
    let count = 0
    for (let i=0;i<hist.length;i++) if ((count+=hist[i])>=total*fraction) return i
  }
  return total ? [quantile(.1),quantile(.9)] : [0,0]
}

export function crownFeatures(p,range) {
  const lower = p.bands[0]+p.bands[1], upper = p.bands[2]
  const quadrants = [1,2,4,8].filter(bit => p.quadrants&bit).length
  const mean = p.first ? p.intensity/p.first : 0
  const spread = range[1]-range[0]
  return {
    coverage:Math.min(step(lower,5,20),step(upper,3,14),step(quadrants,1,3)),
    taper:lower && upper ? (p.radial[0]+p.radial[1])/lower-p.radial[2]/upper : 0,
    outerTop:upper ? p.outer[2]/upper : 0,
    upperShare:p.count ? upper/p.count : 0,
    multiFirst:p.first ? p.multiple/p.first : 0,
    secondaryShare:p.count ? p.secondary/p.count : 0,
    intensityMean:p.first && spread ? clamp((mean-range[0])/spread) : null,
    intensitySpread:p.first && spread ? Math.sqrt(Math.max(0,p.intensity2/p.first-mean*mean))/spread : null
  }
}

// Scores are ecological priors blended with crown shape, not individual species IDs.
export function classifyCrown({h,r,roundness,elevation,southSlope=0},f) {
  const dry = step(southSlope,.07,.45)
  const high = step(elevation,2640,2980)
  const low = 1-step(elevation,2250,2770)
  const short = 1-step(h,3.2,8)
  const broad = step(roundness,.62,.9)
  const coniferPrior = .32+.33*high+.2*step(-southSlope,.04,.5)
  const aspenPrior = .46+.2*(1-high)+.08*(1-dry)
  const scrub = 1.15*short+.65*low*dry+.18*step(r/h,.45,.95)
  const coverage = f.coverage
  const slender = 1-step(r/h,.13,.29)
  const taper = step(f.taper,.08,.28)
  const narrowTip = 1-step(f.outerTop,.04,.32)
  const penetration = step(f.secondaryShare,.35,.65)
  const topHeavy = step(f.upperShare,.25,.56)
  const shape = .5*slender+.2*taper+.1*narrowTip+.1*penetration+.1*(1-topHeavy)
  const conifer = coniferPrior+.30*(1-broad)+coverage*.95*shape
  const aspen = aspenPrior+.30*broad+coverage*.95*(1-shape)
  return scrub>=Math.max(conifer,aspen) ? 2 : conifer>aspen ? 0 : 1
}
