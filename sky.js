import * as T from 'three'
import {seasonalSun,weatherFor} from './seasons.js'

// Cinematic atmosphere: analytic single-scatter sky + painterly clouds, sun/shadows, and an HDR post chain
// (aerial perspective, valley height fog, cloud shadows, bloom, ACES, per-preset grade, vignette, grain).
// Azimuth is clockwise from north; world +x is east, +z is south.

const D2R = Math.PI/180
const BR = [5.8e-6,13.5e-6,33.1e-6], BO = [.65e-6,1.881e-6,.085e-6]
const SHADOW = 40, CLOUD_H = 1900

const P = {
  dawn: {
    glare:1.1, hz:.7, split:[[1.03,.98,1.04],[1.05,.97,.9]],
    label:'Dawn', az:72, el:4.5, skyLift:1, cloudLift:2.5,
    sun:3.4, sunTint:[1,.9,.92], hemi:['#93a7d8','#6e6058',1.05], shadow:.85,
    E:1.25, ray:.8, mie:1.7, g:.8, amb:[.03,.04,.085], disc:60,
    cov:.5, op:.85, cirrus:.85, cSun:1.5, cAmb:[.22,.21,.32],
    aerial:1.7, haze:2.5e-5, fog:[.004,-28,16,40], fogTint:[1,.9,.95],
    exposure:1.75, bloom:.09, thresh:1.6,
    lift:[.012,.004,.03], gamma:[1,.98,1.02], gain:[1.03,.97,.97], sat:1.05, con:.1, vig:.3, cshadow:.25
  },
  golden: {
    glare:1.2, hz:.65, split:[[.98,.99,1.05],[1.07,.98,.86]],
    label:'Golden hour', az:258, el:12, skyLift:0, cloudLift:1,
    sun:4.4, sunTint:[1,.93,.85], hemi:['#9fb4dc','#7a6a4a',1.35], shadow:.9,
    E:1.3, ray:.78, mie:1.4, g:.72, amb:[.03,.045,.09], disc:70,
    cov:.54, op:.9, cirrus:.6, cSun:1.35, cAmb:[.25,.26,.34],
    aerial:1.5, haze:2e-5, fog:[.0022,-34,15,60], fogTint:[1,.93,.85],
    exposure:1.55, bloom:.1, thresh:1.8,
    lift:[.015,.006,.025], gamma:[1.02,1,.98], gain:[1.06,.99,.92], sat:1.12, con:.1, vig:.3, cshadow:.4
  },
  midday: {
    glare:.6, hz:.45, split:[[.98,1,1.04],[1.02,1,.97]],
    label:'Midday', az:165, el:62, skyLift:0, cloudLift:0,
    sun:4.7, sunTint:[1,.97,.93], hemi:['#a8c8f0','#7a7458',1.15], shadow:.92,
    E:1.15, ray:.78, mie:1, g:.76, amb:[.02,.04,.09], disc:90,
    cov:.55, op:.95, cirrus:.35, cSun:1.1, cAmb:[.42,.47,.58],
    aerial:2.2, haze:1.2e-5, fog:[.0006,-40,20,80], fogTint:[.92,.96,1.05],
    exposure:1.45, bloom:.06, thresh:2.2,
    lift:[0,.004,.012], gamma:[1,1,1], gain:[1.01,1,.99], sat:1.1, con:.1, vig:.22, cshadow:.5
  },
  // Cloudless high-pressure noon: cerulean sky, hard sun, crisp dark canopy shadows. Season sets the sun height.
  clear: {
    glare:.5, hz:.4, split:[[.97,1,1.05],[1.01,1,.98]],
    label:'Clear midday', az:172, el:50, skyLift:0, cloudLift:0,
    sun:5.2, sunTint:[1,.98,.95], hemi:['#9cc0ec','#6e6248',.8], shadow:.97,
    E:1, ray:1.08, mie:.3, g:.8, amb:[.008,.024,.08], disc:90,
    cov:1.5, op:0, cirrus:0, cSun:1.1, cAmb:[.42,.47,.58],
    aerial:1.9, haze:6e-6, fog:[.0002,-40,20,80], fogTint:[.9,.96,1.08],
    exposure:1.36, bloom:.05, thresh:2.4,
    lift:[0,.002,.01], gamma:[1,1,1.02], gain:[1.02,1,.98], sat:1.16, con:.2, vig:.2, cshadow:0
  },
  dusk: {
    glare:.7, hz:.8, split:[[.95,.97,1.08],[1.06,.94,.92]],
    label:'Dusk', az:292, el:-1.2, skyLift:2.6, cloudLift:4.5, lightEl:4,
    sun:.7, sunTint:[1,.55,.45], hemi:['#5a6fae','#3c3440',1.7], shadow:.5,
    E:2.2, ray:.8, mie:1.6, g:.75, amb:[.02,.03,.075], disc:0,
    cov:.5, op:.9, cirrus:.9, cSun:1.9, cAmb:[.07,.07,.14],
    aerial:1.8, haze:2.5e-5, fog:[.003,-30,15,40], fogTint:[.75,.8,1.05],
    exposure:3.4, bloom:.12, thresh:1.2,
    lift:[.012,.006,.035], gamma:[1,.97,1.05], gain:[1.05,.95,1.02], sat:1.12, con:.08, vig:.35, cshadow:0
  }
}
export const presets = Object.entries(P).map(([name,p]) => ({name,label:p.label}))
export const defaultLighting = 'clear'

const airmass = c => { const p = Math.max(c,0); return (1+Math.max(-c,0)*60)/(p+.025*Math.exp(-p*11)) }
const transmit = (p,el) => {
  const c = Math.sin(el*D2R), m = airmass(c), mo = 1/(Math.max(c,0)+.1)
  return new T.Vector3(...BR.map((b,i) => Math.exp(-(b*8000*p.ray*m+p.mie*2e-5*1200*m+BO[i]*25000*mo))))
}
const toDir = (az,el) => new T.Vector3(Math.sin(az*D2R)*Math.cos(el*D2R),Math.sin(el*D2R),-Math.cos(az*D2R)*Math.cos(el*D2R))

const ATMOS = `
uniform vec3 uSun, uSunT, uAmb;
uniform float uE, uRay, uMie, uG;
uniform sampler2D tNoise;
uniform vec4 uCloud;
uniform vec2 uWind;
const vec3 BR = vec3(5.8e-6,13.5e-6,33.1e-6);
float airmass(float c){float p=max(c,0.);return (1.+max(-c,0.)*60.)/(p+.025*exp(-p*11.));}
float phaseR(float mu){return .0597*(1.+mu*mu);}
float phaseM(float mu,float g){float g2=g*g;return .0796*(1.-g2)/pow(max(1.+g2-2.*g*mu,1e-4),1.5);}
vec3 inscatter(vec3 dir,vec3 tau){
  float mu = dot(dir,uSun);
  vec3 br = BR*uRay, bm = vec3(uMie*2e-5);
  vec3 s = (br*phaseR(mu)+bm*phaseM(mu,uG))/(br+bm)*12.566;
  return uE*uSunT*s*(1.-exp(-tau))+uAmb*(1.-exp(-tau*4.));
}
vec3 skyColor(vec3 dir){
  return inscatter(dir,(BR*uRay*8000.+uMie*.024)*airmass(dir.y));
}
float fbm(vec2 p){
  return dot(texture2D(tNoise,p),vec4(.5,.25,.125,.0625))+dot(texture2D(tNoise,p*4.03+.37)-.5,vec4(.06,.03,.015,.008));
}
#define CS 4200.
vec2 cloudWarp(vec2 p){return (texture2D(tNoise,p*.31+uWind*.4).rg-.5)*.16+uWind;}
float cloudS(vec2 p){return smoothstep(uCloud.x,uCloud.x+.22,fbm(p));}
`

const SKY_V = `
varying vec3 vDir;
void main(){
  vDir = position;
  gl_Position = (projectionMatrix*modelViewMatrix*vec4(position,1.)).xyww;
}`

const SKY_F = `
${ATMOS}
uniform vec3 uCam, uCloudSun, uCloudAmb;
uniform vec3 uHazeTint;
uniform float uDisc, uCirrus, uHz;
varying vec3 vDir;
void main(){
  vec3 dir = normalize(vDir);
  vec3 sky = skyColor(dir);
  float mu = dot(dir,uSun), up = dir.y+.035;
  vec3 col = sky;
  if (up > 0.) {
    float fade = smoothstep(0.,.08,up);
    col += uSunT*uDisc*smoothstep(.99997,.999985,mu)*(.6+.4*smoothstep(.99997,1.,mu));
    // cirrus: high, streaky, takes the sun's colour strongly
    float t2 = 7000./up;
    vec2 q = (uCam.xz+dir.xz*t2)/26000.;
    q = mat2(.8,.6,-.6,.8)*q*vec2(1.,3.2);
    float ci = smoothstep(.48,.78,fbm(q+uWind*.5))*uCirrus*fade;
    vec3 cic = uCloudSun*(.35+phaseM(mu,.7)*5.)+uCloudAmb*1.2;
    col = mix(col,mix(cic,sky,1.-exp(-t2/90000.)),ci*.55);
    // cumulus: one painterly layer; self-shadowing from two density taps toward the sun
    float t0 = uCloud.z/up;
    vec2 p = (uCam.xz+dir.xz*t0)/CS;
    p += cloudWarp(p);
    float n = fbm(p)+(texture2D(tNoise,p*9.1+uWind*2.).r-.5)*.07;
    float d = smoothstep(uCloud.x,uCloud.x+.32,n);
    if (uCloud.w > .5) {
      vec2 tower = (uCam.xz+dir.xz*t0*1.85)/CS;
      d = max(d,.82*smoothstep(.48,.70,fbm(tower+cloudWarp(tower))));
    }
    vec2 sd = uSun.xz/max(length(uSun.xz),1e-3)*(.006+.02*(1.-uSun.y));
    float o1 = smoothstep(uCloud.x,uCloud.x+.32,fbm(p+sd)), o2 = smoothstep(uCloud.x,uCloud.x+.32,fbm(p+sd*2.5));
    float sh = exp(-(o1*1.6+o2*1.2)*(1.+d));
    float edge = 1.-smoothstep(0.,.55,d);
    vec3 sunC = uCloudSun*(.55+phaseM(mu,.55)*2.2);
    vec3 L = uCloudAmb*(1.1-.45*d)+sunC*(sh*(1.-.55*d*uSun.y)+edge*phaseM(mu,.88)*5.);
    L = mix(L,sky,1.-exp(-t0/45000.));
    float a = smoothstep(0.,.45,d);
    float k = fade*uCloud.y*exp(-t0/80000.);
    col = mix(col,L,a*k);
  } else col *= 1.+dir.y*2.;
  // distance haze band: the sky bleeds into the same colour the terrain fog fades to, so the horizon has no seam
  float mu2 = dot(dir,uSun);
  vec3 hc = (uE*uSunT*(.25+phaseM(mu2,.5)*2.)+uAmb*4.)*uHazeTint;
  col = mix(col,hc,uHz*exp(-max(dir.y,0.)*14.)*(1.-.55*smoothstep(.9,1.,mu2)));
  gl_FragColor = vec4(col,1.);
}`

const QUAD_V = `varying vec2 vUv; void main(){vUv = uv; gl_Position = vec4(position.xy,0.,1.);}`

const BRIGHT_F = `
uniform sampler2D tSrc; uniform vec2 uTexel; uniform float uThresh;
varying vec2 vUv;
vec3 tap(vec2 o){vec3 c = texture2D(tSrc,vUv+o*uTexel).rgb; return c/(1.+max(c.r,max(c.g,c.b))*.1);}
void main(){
  vec3 c = (tap(vec2(-1.,-1.))+tap(vec2(1.,-1.))+tap(vec2(-1.,1.))+tap(vec2(1.,1.)))*.25;
  float l = max(c.r,max(c.g,c.b));
  c *= max(l-uThresh,0.)/max(l,1e-4);
  gl_FragColor = vec4(min(c,vec3(60.)),1.);
}`

const BLUR_F = `
uniform sampler2D tSrc; uniform vec2 uDir;
varying vec2 vUv;
void main(){
  vec3 c = texture2D(tSrc,vUv).rgb*.227;
  c += (texture2D(tSrc,vUv+uDir*1.385).rgb+texture2D(tSrc,vUv-uDir*1.385).rgb)*.316;
  c += (texture2D(tSrc,vUv+uDir*3.231).rgb+texture2D(tSrc,vUv-uDir*3.231).rgb)*.070;
  gl_FragColor = vec4(c,1.);
}`

const FINAL_F = `
${ATMOS}
uniform sampler2D tColor, tDepth, tB1, tB2;
uniform mat4 uProjInv, uCamWorld;
uniform vec3 uCam, uFogTint, uLift, uGamma, uGain, uSplitS, uSplitH, uSunScr;
uniform vec4 uFog;
uniform vec2 uRes;
uniform float uGlare, uNear, uFar, uTime, uAerial, uHaze, uExposure, uBloom, uVig, uSat, uCon, uCShadow;
varying vec2 vUv;
float hash(vec2 p){vec3 q = fract(vec3(p.xyx)*.1031); q += dot(q,q.yzx+33.33); return fract((q.x+q.y)*q.z);}
vec3 aces(vec3 v){
  v = mat3(.59719,.07600,.02840,.35458,.90834,.13383,.04823,.01566,.83777)*v;
  v = (v*(v+.0245786)-.000090537)/(v*(.983729*v+.4329510)+.238081);
  return mat3(1.60475,-.10208,-.00327,-.53108,1.10813,-.07276,-.07367,-.00605,1.07602)*v;
}
vec3 srgb(vec3 c){c = clamp(c,0.,1.); return mix(c*12.92,1.055*pow(c,vec3(1./2.4))-.055,step(.0031308,c));}
void main(){
  vec3 c = texture2D(tColor,vUv).rgb;
  float z = texture2D(tDepth,vUv).r;
  vec4 v = uProjInv*vec4(vUv*2.-1.,1.,1.);
  vec3 rv = v.xyz/v.w, dir = normalize(mat3(uCamWorld)*rv);
  if (z < 1.) {
    float vz = uNear*uFar/((uFar-uNear)*z-uFar), d = length(rv*(vz/rv.z));
    vec3 wp = uCam+dir*d;
    if (uCShadow > 0.) {
      vec2 q = (wp.xz+uSun.xz/max(uSun.y,.08)*(${CLOUD_H.toFixed(1)}-(wp.y-uCam.y)))/CS;
      c *= 1.-uCShadow*smoothstep(0.,.3,cloudS(q+cloudWarp(q)))*uCloud.y;
    }
    vec3 tr = exp(-(BR*uRay+uHaze)*d*uAerial);
    c = c*tr+inscatter(dir,vec3(1e9))*(1.-tr);
    // exponential height fog relative to the camera, integrated from uFog.w metres out
    float L = max(d-uFog.w,0.), h0 = dir.y*uFog.w-uFog.y, k = dir.y/uFog.z;
    float od = uFog.x*exp(min(-h0/uFog.z,60.))*(abs(k*L) > 1e-3 ? (1.-exp(min(-k*L,60.)))/k : L);
    float mu = dot(dir,uSun);
    vec3 fc = (uE*uSunT*(.25+phaseM(mu,.5)*2.)+uAmb*4.)*uFogTint;
    c = mix(fc,c,exp(-min(od,30.)));
  }
  // veiling sun glare: scatters in the lens, so it washes over terrain too, and is cut by whatever covers the disc
  if (uGlare > 0. && uSunScr.z > 0.) {
    float vis = 0.;
    for (int i = 0; i < 5; i++) {
      vec2 o = i == 0 ? vec2(0.) : vec2(i < 3 ? (i == 1 ? -1. : 1.) : 0., i < 3 ? 0. : (i == 3 ? -1. : 1.))*.012;
      vis += step(.99999,texture2D(tDepth,clamp(uSunScr.xy+o,.001,.999)).r);
    }
    float m = max(dot(dir,uSun),0.), up = smoothstep(-.03,.05,uSun.y);
    float g = pow(m,2000.)*2.+pow(m,220.)*.45+pow(m,24.)*.05+pow(m,8.)*.01;
    c += uSunT*uE*uGlare*g*vis*.45*up;
  }
  c += texture2D(tB1,vUv).rgb*uBloom+texture2D(tB2,vUv).rgb*uBloom*1.4;
  c = aces(c*uExposure);
  c = srgb(c);
  c *= mix(uSplitS,uSplitH,smoothstep(.15,.85,dot(c,vec3(.2126,.7152,.0722))));
  c = uGain*(c+uLift*(1.-c));
  c = pow(max(c,0.),1./uGamma);
  c = mix(c,c*c*(3.-2.*c),uCon);
  c = mix(vec3(dot(c,vec3(.2126,.7152,.0722))),c,uSat);
  vec2 vp = (vUv-.5)*vec2(uRes.x/uRes.y,1.);
  c *= 1.-uVig*smoothstep(.35,1.1,length(vp));
  float g = hash(vUv*uRes+fract(uTime)*317.)+hash(vUv*uRes*1.7+fract(uTime*1.3)*211.)-1.;
  c += g*(.012+.02*(1.-c));
  gl_FragColor = vec4(c,1.);
}`

function noiseTexture(S = 128) {
  const data = new Uint8Array(S*S*4)
  ;[4,8,16,32].forEach((n,ch) => {
    let s = 1013+ch*7919
    const rnd = () => (s = s*16807%2147483647)/2147483647
    const g = Float32Array.from({length:n*n},rnd)
    const q = t => t*t*t*(t*(t*6-15)+10)
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      const fx = x/S*n, fy = y/S*n, ix = Math.floor(fx), iy = Math.floor(fy), u = q(fx-ix), v = q(fy-iy)
      const a = g[iy*n+ix], b = g[iy*n+(ix+1)%n], c = g[(iy+1)%n*n+ix], d = g[(iy+1)%n*n+(ix+1)%n]
      data[(y*S+x)*4+ch] = (a+(b-a)*u+(c-a+(a-b-c+d)*u)*v)*255
    }
  })
  const tex = new T.DataTexture(data,S,S)
  tex.wrapS = tex.wrapT = T.RepeatWrapping
  tex.magFilter = T.LinearFilter
  tex.minFilter = T.LinearMipmapLinearFilter
  tex.generateMipmaps = true
  tex.needsUpdate = true
  return tex
}

export function atmosphere(renderer, scene) {
  renderer.shadowMap.enabled = true
  // PCFSoftShadowMap was removed in r18x; PCF with a radius gives the soft Vogel-disk filter.
  renderer.shadowMap.type = T.PCFShadowMap
  scene.fog = null

  const noise = noiseTexture()
  const shared = {
    uSun:{value:new T.Vector3(0,1,0)}, uSunT:{value:new T.Vector3(1,1,1)}, uAmb:{value:new T.Vector3()},
    uE:{value:1}, uRay:{value:1}, uMie:{value:1}, uG:{value:.76}, tNoise:{value:noise},
    uCloud:{value:new T.Vector4(.5,1,0,0)}, uWind:{value:new T.Vector2()}, uCam:{value:new T.Vector3()}
  }
  const skyMat = new T.ShaderMaterial({
    uniforms:{...shared, uCloudSun:{value:new T.Vector3()}, uCloudAmb:{value:new T.Vector3()}, uDisc:{value:0}, uCirrus:{value:0}, uHz:{value:0}, uHazeTint:{value:new T.Vector3()}},
    vertexShader:SKY_V, fragmentShader:SKY_F, side:T.BackSide, depthWrite:false, fog:false
  })
  const dome = new T.Mesh(new T.SphereGeometry(10,48,24),skyMat)
  dome.name = 'sky'
  dome.frustumCulled = false
  // drawn last among opaques at z = w so early-z skips every covered pixel
  dome.renderOrder = 1e9
  dome.onBeforeRender = (r,s,camera) => { dome.position.setFromMatrixPosition(camera.matrixWorld); dome.updateMatrixWorld() }

  const sun = new T.DirectionalLight('#fff',4)
  sun.name = 'sun'
  sun.castShadow = true
  sun.shadow.mapSize.set(2048,2048)
  Object.assign(sun.shadow.camera,{left:-SHADOW,right:SHADOW,top:SHADOW,bottom:-SHADOW,near:1,far:900})
  sun.shadow.camera.updateProjectionMatrix()
  sun.shadow.radius = 2.5
  sun.shadow.normalBias = .03
  sun.shadow.bias = -.0002
  const hemi = new T.HemisphereLight('#fff','#888',1)
  scene.add(sun,sun.target,hemi,dome)

  const depthTexture = new T.DepthTexture(1,1,T.FloatType)
  depthTexture.format = T.DepthStencilFormat
  const target = new T.WebGLRenderTarget(1,1,{type:T.HalfFloatType,samples:4,stencilBuffer:true,depthTexture})
  const half = {type:T.HalfFloatType,depthBuffer:false}
  const bloom = [0,1,2,3].map(() => new T.WebGLRenderTarget(1,1,half))
  const ortho = new T.OrthographicCamera(-1,1,1,-1,0,1)
  const tri = new T.BufferGeometry()
  tri.setAttribute('position',new T.Float32BufferAttribute([-1,-1,0,3,-1,0,-1,3,0],3))
  tri.setAttribute('uv',new T.Float32BufferAttribute([0,0,2,0,0,2],2))
  const quad = new T.Mesh(tri)
  quad.frustumCulled = false
  const mat = (fragmentShader,uniforms) => new T.ShaderMaterial({vertexShader:QUAD_V,fragmentShader,uniforms,depthTest:false,depthWrite:false})
  const bright = mat(BRIGHT_F,{tSrc:{value:target.texture},uTexel:{value:new T.Vector2()},uThresh:{value:1}})
  const blur = mat(BLUR_F,{tSrc:{value:null},uDir:{value:new T.Vector2()}})
  const final = mat(FINAL_F,{...shared,
    tColor:{value:target.texture}, tDepth:{value:target.depthTexture}, tB1:{value:bloom[0].texture}, tB2:{value:bloom[2].texture},
    uProjInv:{value:new T.Matrix4()}, uCamWorld:{value:new T.Matrix4()}, uFogTint:{value:new T.Vector3()},
    uSplitS:{value:new T.Vector3(1,1,1)}, uSplitH:{value:new T.Vector3(1,1,1)}, uSunScr:{value:new T.Vector3()}, uGlare:{value:0},
    uLift:{value:new T.Vector3()}, uGamma:{value:new T.Vector3()}, uGain:{value:new T.Vector3()},
    uFog:{value:new T.Vector4()}, uRes:{value:new T.Vector2()}, uNear:{value:.1}, uFar:{value:1e4}, uTime:{value:0},
    uAerial:{value:1}, uHaze:{value:0}, uExposure:{value:1}, uBloom:{value:0}, uVig:{value:0}, uSat:{value:1}, uCon:{value:0}, uCShadow:{value:0}
  })
  const pass = (material,out) => {
    quad.material = material
    renderer.setRenderTarget(out)
    renderer.render(quad,ortho)
  }

  let preset, season, weatherEnabled, lightDir = new T.Vector3(0,1,0)
  const focus = new T.Vector3(), basis = {r:new T.Vector3(),u:new T.Vector3(),f:new T.Vector3()}
  const place = () => {
    const {r,u,f} = basis, texel = 2*SHADOW/sun.shadow.mapSize.x
    f.copy(lightDir).negate()
    r.crossVectors(f,Math.abs(f.y) > .99 ? new T.Vector3(0,0,1) : new T.Vector3(0,1,0)).normalize()
    u.crossVectors(r,f)
    // snap the shadow camera to whole texels so shadows don't crawl as the rider moves
    const x = Math.round(focus.dot(r)/texel)*texel, y = Math.round(focus.dot(u)/texel)*texel, z = focus.dot(f)
    sun.target.position.copy(r).multiplyScalar(x).addScaledVector(u,y).addScaledVector(f,z)
    sun.position.copy(sun.target.position).addScaledVector(lightDir,450)
    sun.updateMatrixWorld()
    sun.target.updateMatrixWorld()
  }

  const v3 = (u,a) => u.value.set(...a)
  const set = name => {
    preset = Object.hasOwn(P,name) ? name : defaultLighting
    const p = P[preset]
    const [az,el] = season ? seasonalSun(season,preset,p.az,p.el) : [p.az,p.el]
    const lightEl = (p.lightEl ?? p.el)+el-p.el
    const weather = season ? weatherFor(season,weatherEnabled,preset) : 'clear'
    const snow = weather==='snow', storm = weather==='storm'
    const dir = toDir(az,el)
    lightDir = toDir(az,Math.max(lightEl,.5))
    shared.uSun.value.copy(dir)
    shared.uSunT.value.copy(transmit(p,el+p.skyLift))
    v3(shared.uAmb,p.amb)
    shared.uE.value = p.E; shared.uRay.value = p.ray; shared.uMie.value = p.mie; shared.uG.value = p.g
    shared.uCloud.value.set(snow ? .22 : storm ? .39 : p.cov,snow ? 1 : p.op,CLOUD_H,storm ? 1 : 0)
    const cs = transmit(p,el+p.cloudLift).multiplyScalar(p.E*p.cSun*(snow ? .48 : storm ? .72 : 1))
    skyMat.uniforms.uCloudSun.value.copy(cs)
    v3(skyMat.uniforms.uCloudAmb,p.cAmb)
    skyMat.uniforms.uDisc.value = p.disc
    skyMat.uniforms.uCirrus.value = p.cirrus
    skyMat.uniforms.uHz.value = snow ? p.hz*1.25 : p.hz
    v3(skyMat.uniforms.uHazeTint,p.fogTint)
    const lt = transmit(p,Math.max(lightEl,.5))
    const m = Math.max(lt.x,lt.y,lt.z)
    sun.color.setRGB(lt.x/m*p.sunTint[0],lt.y/m*p.sunTint[1],lt.z/m*p.sunTint[2],T.LinearSRGBColorSpace)
    sun.intensity = p.sun*(snow ? .46 : storm ? .8 : 1)
    sun.shadow.intensity = p.shadow*(snow ? .4 : 1)
    hemi.color.set(p.hemi[0])
    hemi.groundColor.set(p.hemi[1])
    hemi.intensity = p.hemi[2]
    const f = final.uniforms
    f.uFog.value.set(...p.fog); v3(f.uFogTint,p.fogTint)
    v3(f.uSplitS,p.split[0]); v3(f.uSplitH,p.split[1]); f.uGlare.value = p.glare*(snow ? .5 : storm ? .3 : 1)
    v3(f.uLift,p.lift); v3(f.uGamma,p.gamma); v3(f.uGain,p.gain)
    f.uAerial.value = p.aerial; f.uHaze.value = p.haze; f.uExposure.value = p.exposure
    f.uBloom.value = p.bloom; f.uVig.value = p.vig; f.uSat.value = p.sat; f.uCon.value = p.con; f.uCShadow.value = p.cshadow
    bright.uniforms.uThresh.value = p.thresh
    place()
  }

  const follow = (camera, at) => {
    dome.position.copy(camera.position)
    shared.uCam.value.copy(camera.position)
    if (at) focus.copy(at)
    place()
  }

  const quality = ({shadowSize,samples}) => {
    if (sun.shadow.mapSize.x !== shadowSize) {
      sun.shadow.mapSize.set(shadowSize,shadowSize)
      sun.shadow.needsUpdate = true
    }
    const supportedSamples = Math.min(samples,renderer.capabilities.maxSamples)
    if (target.samples !== supportedSamples) {
      target.samples = supportedSamples
      target.dispose()
    }
  }

  let w = 0, h = 0
  const resize = () => {
    const W = renderer.domElement.width, H = renderer.domElement.height
    if (W === w && H === h) return
    w = W; h = H
    target.setSize(w,h)
    const q = [Math.max(1,w>>2),Math.max(1,h>>2)], e = [Math.max(1,w>>3),Math.max(1,h>>3)]
    bloom[0].setSize(...q); bloom[1].setSize(...q); bloom[2].setSize(...e); bloom[3].setSize(...e)
    final.uniforms.uRes.value.set(w,h)
  }

  const sunView = new T.Vector4()
  const render = camera => {
    resize()
    const t = performance.now()/1000
    shared.uWind.value.set(t*.0009,t*.0004)
    shared.uCam.value.setFromMatrixPosition(camera.matrixWorld)
    const prevTarget = renderer.getRenderTarget(), auto = renderer.autoClear
    renderer.autoClear = true
    renderer.setRenderTarget(target)
    renderer.render(scene,camera)
    renderer.autoClear = false
    const f = final.uniforms
    f.uProjInv.value.copy(camera.projectionMatrixInverse)
    f.uCamWorld.value.copy(camera.matrixWorld)
    f.uNear.value = camera.near; f.uFar.value = camera.far; f.uTime.value = t
    sunView.set(shared.uSun.value.x,shared.uSun.value.y,shared.uSun.value.z,0).applyMatrix4(camera.matrixWorldInverse)
    const front = sunView.z < -1e-3
    sunView.applyMatrix4(camera.projectionMatrix)
    f.uSunScr.value.set(front ? sunView.x/sunView.w*.5+.5 : 0,front ? sunView.y/sunView.w*.5+.5 : 0,front ? 1 : 0)
    bright.uniforms.uTexel.value.set(1/w,1/h)
    pass(bright,bloom[0])
    blur.uniforms.tSrc.value = bloom[0].texture; blur.uniforms.uDir.value.set(1/bloom[0].width,0); pass(blur,bloom[1])
    blur.uniforms.tSrc.value = bloom[1].texture; blur.uniforms.uDir.value.set(0,1/bloom[0].height); pass(blur,bloom[0])
    blur.uniforms.tSrc.value = bloom[0].texture; blur.uniforms.uDir.value.set(2/bloom[0].width,0); pass(blur,bloom[3])
    blur.uniforms.tSrc.value = bloom[3].texture; blur.uniforms.uDir.value.set(0,1/bloom[2].height); pass(blur,bloom[2])
    pass(final,prevTarget)
    renderer.autoClear = auto
  }

  const dispose = () => {
    scene.remove(sun,sun.target,hemi,dome)
    sun.dispose(); hemi.dispose()
    dome.geometry.dispose(); skyMat.dispose(); noise.dispose()
    target.depthTexture.dispose(); target.dispose(); bloom.forEach(b => b.dispose())
    tri.dispose(); [bright,blur,final].forEach(m => m.dispose())
  }

  set(defaultLighting)
  return {set,follow,render,quality,sun,dispose,get preset() { return preset },
    setSeason(value,enabled) {
      season = value
      weatherEnabled = enabled
      set(preset)
    }}
}
