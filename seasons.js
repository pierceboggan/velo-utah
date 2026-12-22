// Snow lines are in NAVD88 meters, like the authored terrain.
const latitude = 40.64
const profiles = {
  summer:{label:'Summer',date:[6,21],dry:0,aspen:0,scrub:0,leaves:[1,1],snowLine:3400,snow:0,banks:0,weather:'storm'},
  'early-fall':{label:'Early fall',date:[9,10],dry:.52,aspen:.43,scrub:.38,leaves:[.97,.98],snowLine:3400,snow:0,banks:0},
  'peak-fall':{label:'Peak fall',date:[9,28],dry:.85,aspen:1,scrub:1,leaves:[.83,.93],snowLine:3400,snow:0,banks:0},
  'early-snow':{label:'Early snow',date:[11,8],dry:1,aspen:.76,scrub:.86,leaves:[.12,.42],snowLine:2475,snow:.85,banks:.12,weather:'snow'},
  winter:{label:'Winter',date:[12,21],dry:1,aspen:0,scrub:.65,leaves:[0,.18],snowLine:1680,snow:1,banks:.72,weather:'snow'}
}

export const seasonKey = 'velo-utah:season'
export const weatherKey = 'velo-utah:weather'
export const seasons = Object.entries(profiles).map(([name,{label}]) => ({name,label}))
export const seasonSelection = value => Object.hasOwn(profiles,value) ? value : 'auto'
const calendar = new Intl.DateTimeFormat('en-US',{timeZone:'America/Denver',month:'numeric',day:'numeric'})
const daysBeforeMonth = [0,31,59,90,120,151,181,212,243,273,304,334]
const declination = (month,day) => -23.44*Math.cos(2*Math.PI*(daysBeforeMonth[month-1]+day+10)/365)

export function resolveSeason(selection,date = new Date()) {
  const parts = calendar.formatToParts(date)
  let month = Number(parts.find(p => p.type==='month').value)
  let day = Number(parts.find(p => p.type==='day').value)
  const calendarDay = month*100+day
  const choice = seasonSelection(selection)
  const name = choice !== 'auto' ? choice : calendarDay < 416 || calendarDay >= 1201 ? 'winter'
    : calendarDay < 601 || calendarDay >= 1016 ? 'early-snow'
      : calendarDay < 901 ? 'summer' : calendarDay < 920 ? 'early-fall' : 'peak-fall'
  const profile = profiles[name]
  if (choice !== 'auto') [month,day] = profile.date
  return {...profile,name,declination:declination(month,day)}
}

export function seasonalSun(season,lighting,az,el) {
  const altitude = season.declination-declination(9,22)
  if (lighting==='midday' || lighting==='clear') return [az,90-latitude+season.declination]
  // Keep the low-sun presets near the horizon and shift the sunrise/sunset bearing.
  return [az+(lighting==='dawn' ? -1 : 1)*altitude*1.25,el+altitude*.09]
}

export function weatherFor(season,enabled,lighting) {
  if (!enabled) return 'clear'
  if (season.weather==='snow') return 'snow'
  return season.weather==='storm' && lighting==='midday' ? 'storm' : 'clear'
}

export function seasonUniforms() {
  const uniforms = {
    seasonSnow:{value:new Float32Array(3)},
    seasonDry:{value:0},
    seasonLeaves:{value:new Float32Array(2)},
    seasonColor:{value:new Float32Array(2)}
  }
  return {uniforms,set(season) {
    uniforms.seasonSnow.value.set([season.snowLine,season.snow,season.banks])
    uniforms.seasonDry.value = season.dry
    uniforms.seasonLeaves.value.set(season.leaves)
    uniforms.seasonColor.value.set([season.aspen,season.scrub])
  }}
}

// Use the same world-space coverage on both sides of the lidar/aerial handoff.
export const snowGLSL = `
uniform vec3 seasonSnow;
float snowCover(vec3 p,float up) {
  if (seasonSnow.y <= 0. || p.y < seasonSnow.x-180.) return 0.;
  float drift = sin(p.x*.055+p.z*.035)*sin(p.z*.071-p.x*.022);
  float elevation = p.y-seasonSnow.x+70.*drift;
  return seasonSnow.y*smoothstep(-110.,260.,elevation)*smoothstep(.48,.89,up);
}
`

export const groundSeasonGLSL = `
uniform float seasonDry;
vec3 dryGround(vec3 color) {
  // Cured meadow reads as ochre and olive; very dark conifer stands keep their color.
  float L = dot(color,vec3(.2126,.7152,.0722));
  float green = smoothstep(-.012,.045,color.g-color.r)*smoothstep(.01,.05,L);
  vec3 cured = mix(color*vec3(1.42,1.02,.58),L*vec3(1.3,1.,.55),.6);
  return mix(color,cured,seasonDry*green);
}
`
