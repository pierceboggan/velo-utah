import * as T from 'three'
import {groundSeasonGLSL,snowGLSL} from './seasons.js'

// Wasatch Back ground: a splatted terrain material (6 procedural layers in one texture array) and
// instanced ground cover (grass, flowers, sagebrush, litter, rocks) placed from sparse ground samples.

const TAU = Math.PI*2
const clamp = (x,a=0,b=1) => Math.min(b,Math.max(a,x))
const fr = x => x-Math.floor(x)
const smooth = (a,b,x) => { const t = clamp((x-a)/(b-a)); return t*t*(3-2*t) }
const rng = s => () => {
  s = s+0x6d2b79f5|0
  let t = Math.imul(s^s>>>15,1|s)
  t = t+Math.imul(t^t>>>7,61|t)^t
  return ((t^t>>>14)>>>0)/4294967296
}
const pick = (r,list) => list[r()*list.length|0]
const hex = h => { const n = parseInt(h.slice(1),16); return [n>>16,n>>8&255,n&255] }
const css = (c,k=1,a=1) => `rgba(${Math.min(255,c[0]*k)|0},${Math.min(255,c[1]*k)|0},${Math.min(255,c[2]*k)|0},${a})`

// Integer-hashed value noise, bit-identical to gH/gV in the shaders so cover placement matches the ground.
const ih = (x,y) => {
  let h = Math.imul(x|0,374761393)+Math.imul(y|0,668265263)|0
  h = Math.imul(h^h>>>13,1274126177)
  h ^= h>>>16
  return (h&0xffffff)/16777216
}
const vn = (x,y) => {
  const ix = Math.floor(x), iy = Math.floor(y), fx = x-ix, fy = y-iy, u = fx*fx*(3-2*fx), v = fy*fy*(3-2*fy)
  const a = ih(ix,iy), b = ih(ix+1,iy), c = ih(ix,iy+1), d = ih(ix+1,iy+1)
  return a+(b-a)*u+(c-a)*v+(a-b-c+d)*u*v
}

const NOISE = /* glsl */`
float gH(ivec2 p){uint h=uint(p.x)*374761393u+uint(p.y)*668265263u;h=(h^(h>>13))*1274126177u;h^=h>>16;return float(h&0xffffffu)/16777216.;}
float gV(vec2 x){vec2 i=floor(x),f=x-i,u=f*f*(3.-2.*f);ivec2 p=ivec2(i);
  float a=gH(p),b=gH(p+ivec2(1,0)),c=gH(p+ivec2(0,1)),d=gH(p+ivec2(1,1));
  return a+(b-a)*u.x+(c-a)*u.y+(a-b-c+d)*u.x*u.y;}`

// Layer weights from slope/canopy/road + world noise; zones() is the JS mirror of ZONES.
const ZONES = /* glsl */`
float zJit = gV(xz*.11+vec2(3,7));
float zGreen = max(smoothstep(.5,.66,gV(xz/70.)*.65+gV(xz/23.+vec2(31,17))*.35),smoothstep(.1,.45,zCan)*.7);
float zNeed = smoothstep(.35,.7,zCan+(zJit-.5)*.35);
float zRock = smoothstep(.16,.26,zSteep+(zJit-.5)*.12);
float zSh = smoothstep(.14,.74,zRoad+(gV(xz*.6)-.5)*.14);
float zDirt = max(max(smoothstep(.68,.8,gV(xz/14.+vec2(5,9))*.7+gV(xz/4.3)*.3),smoothstep(.12,.3,zRoad+(zJit-.5)*.15)*.9),smoothstep(.1,.18,zSteep)*.5);`

let RS = 0
const R = () => ((RS = Math.imul(RS,1664525)+1013904223|0)>>>0)/4294967296
const reseed = s => { let h = Math.imul(s^s>>>16,0x45d9f3b); h = Math.imul(h^h>>>16,0x45d9f3b); RS = h^h>>>16 }
// Writes into the shared Z; noise taps are skipped where they can't change the result.
const Z = {jit:.5,green:0,need:0,rock:0,sh:0,dirt:0}
function zones(x,z,steep,can,road) {
  const jit = Z.jit = can > .17 || steep > .09 || road > .04 ? vn(x*.11+3,z*.11+7) : .5
  const g0 = vn(x/70,z/70)
  Z.green = Math.max(g0 < .23 ? 0 : smooth(.5,.66,g0*.65+vn(x/23+31,z/23+17)*.35),smooth(.1,.45,can)*.7)
  Z.need = smooth(.35,.7,can+(jit-.5)*.35)
  Z.rock = smooth(.16,.26,steep+(jit-.5)*.12)
  Z.sh = road > .08 ? smooth(.14,.74,road+(vn(x*.6,z*.6)-.5)*.14) : 0
  const d0 = vn(x/14+5,z/14+9)
  Z.dirt = Math.max(d0 < .54 ? 0 : smooth(.68,.8,d0*.7+vn(x/4.3,z/4.3)*.3),smooth(.12,.3,road+(jit-.5)*.15)*.9,smooth(.1,.18,steep)*.5)
  return Z
}
// ---------- ground layer textures ----------

const N = 512
// dry grass, green grass, dirt, rock, needle litter, shoulder gravel
const TILE = [3,3,3,4.5,2.4,1.8]
const RELIEF = [.03,.03,.025,.05,.02,.02]
const ROUGH = [.95,.92,.95,.82,.9,.88]

function canvas(n) {
  const c = document.createElement('canvas')
  c.width = c.height = n
  return [c,c.getContext('2d',{willReadFrequently:true})]
}

function wrapped(x0,y0,w,h,x,y,m,fn) {
  for (const ox of [-w,0,w]) for (const oy of [-h,0,h]) {
    const px = x+ox, py = y+oy
    if (px > x0-m && px < x0+w+m && py > y0-m && py < y0+h+m) fn(px,py)
  }
}

// lattice hashes are cached per (period, seed) so per-pixel painting is table lookups
const LAT = new Map()
const lattice = (gx,gy,o,n) => {
  const key = ((gx*1024+gy)*4+n)*4e6+o
  let t = LAT.get(key)
  if (!t) {
    t = new Float32Array(gx*gy*n)
    for (let y = 0; y < gy; y++) for (let x = 0; x < gx; x++) for (let c = 0; c < n; c++) t[(y*gx+x)*n+c] = ih(x+o,y+c*50000)
    LAT.set(key,t)
  }
  return t
}
const pn = (x,y,P,s) => {
  const ix = Math.floor(x), iy = Math.floor(y), fx = x-ix, fy = y-iy, u = fx*fx*(3-2*fx), v = fy*fy*(3-2*fy)
  const x0 = (ix%P+P)%P, y0 = (iy%P+P)%P, x1 = (x0+1)%P, y1 = (y0+1)%P, t = lattice(P,P,s*7919,1)
  const a = t[y0*P+x0], b = t[y0*P+x1], c = t[y1*P+x0], d = t[y1*P+x1]
  return a+(b-a)*u+(c-a)*v+(a-b-c+d)*u*v
}
const fbm = (u,v,P,oct,s) => {
  let f = 0, a = .5, t = 0
  for (let o = 0; o < oct; o++) { f += a*pn(u*P,v*P,P,s+o*131); t += a; a *= .5; P *= 2 }
  return f/t
}
const W = {f1:0,f2:0,id:0}
function wor(u,v,gx,gy,s,j=.85) {
  const x = u*gx, y = v*gy, ix = Math.floor(x), iy = Math.floor(y), t = lattice(gx,gy,s*7919,3)
  let f1 = 9, f2 = 9, id = 0
  for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
    const cx = ix+dx, cy = iy+dy, q = (((cy%gy+gy)%gy)*gx+(cx%gx+gx)%gx)*3
    const px = cx+.5+(t[q]-.5)*j, py = cy+.5+(t[q+1]-.5)*j, d = (px-x)**2+(py-y)**2
    if (d < f1) { f2 = f1; f1 = d; id = t[q+2] } else if (d < f2) f2 = d
  }
  W.f1 = Math.sqrt(f1); W.f2 = Math.sqrt(f2); W.id = id
}
const setc = (c,a,b,t,k=1) => { c[0] = (a[0]+(b[0]-a[0])*t)*k; c[1] = (a[1]+(b[1]-a[1])*t)*k; c[2] = (a[2]+(b[2]-a[2])*t)*k }

function surface(seed,base) {
  const r = rng(seed), [,g] = canvas(N), [,k] = canvas(N)
  const ci = g.createImageData(N,N), hi = k.createImageData(N,N), c = [0,0,0]
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const h = clamp(base(x/N,y/N,c,x,y)), i = (y*N+x)*4
    ci.data[i] = c[0]; ci.data[i+1] = c[1]; ci.data[i+2] = c[2]; ci.data[i+3] = 255
    hi.data[i] = hi.data[i+1] = hi.data[i+2] = h*255; hi.data[i+3] = 255
  }
  g.putImageData(ci,0,0)
  k.putImageData(hi,0,0)
  return {r,g,k}
}

const gray = h => `rgb(${h*255|0},${h*255|0},${h*255|0})`

// Quadratic strokes drawn identically into color and height; make(r) -> [x,y,cx,cy,ex,ey] (control/end relative)
function strokes(S,n,width,colors,hs,make,alpha=1) {
  const cb = colors.map(() => []), hb = hs.map(() => [])
  for (let i = 0; i < n; i++) {
    const s = make(S.r)
    if (!s) continue
    const ci = S.r()*colors.length|0, hi = S.r()*hs.length|0, m = Math.abs(s[4])+Math.abs(s[5])+width+2
    wrapped(0,0,N,N,s[0],s[1],m,(px,py) => {
      cb[ci].push(px,py,px+s[2],py+s[3],px+s[4],py+s[5])
      hb[hi].push(px,py,px+s[2],py+s[3],px+s[4],py+s[5])
    })
  }
  for (const [ctx,list,style] of [[S.g,cb,colors.map(c => css(hex(c),1,alpha))],[S.k,hb,hs.map(gray)]]) {
    ctx.lineWidth = width
    ctx.lineCap = 'round'
    list.forEach((b,j) => {
      ctx.strokeStyle = style[j]
      ctx.beginPath()
      for (let q = 0; q < b.length; q += 6) { ctx.moveTo(b[q],b[q+1]); ctx.quadraticCurveTo(b[q+2],b[q+3],b[q+4],b[q+5]) }
      ctx.stroke()
    })
  }
}

// filled ellipses into color (and height when h given)
function blobs(S,n,colors,h,make,alpha=1) {
  for (let i = 0; i < n; i++) {
    const b = make(S.r)
    if (!b) continue
    const col = css(hex(pick(S.r,colors)),.9+S.r()*.2,alpha)
    wrapped(0,0,N,N,b[0],b[1],Math.max(b[2],b[3])+2,(px,py) => {
      S.g.fillStyle = col
      S.g.beginPath(); S.g.ellipse(px,py,b[2],b[3],b[4]||0,0,TAU); S.g.fill()
      if (h === undefined) return
      S.k.fillStyle = gray(h)
      S.k.beginPath(); S.k.ellipse(px,py,b[2],b[3],b[4]||0,0,TAU); S.k.fill()
    })
  }
}

const dir = (r,len,curl=.4) => {
  const a = r()*TAU, c = (r()-.5)*curl
  return [Math.cos(a)*len*.5-Math.sin(a)*len*c,Math.sin(a)*len*.5+Math.cos(a)*len*c,Math.cos(a)*len,Math.sin(a)*len]
}

function grassLayer(seed,soilA,soilB,thatch,blades) {
  const A = hex(soilA), B = hex(soilB)
  const S = surface(seed,(u,v,c,x,y) => {
    const n = fbm(u,v,4,4,seed), m = fbm(u,v,16,3,seed+1)
    setc(c,A,B,clamp(n*1.5-.25),.86+.28*m+(ih(x,y+seed)-.5)*.12)
    return .2+.25*n
  })
  strokes(S,9000,1.6,thatch,[.35,.45,.55],r => [r()*N,r()*N,...dir(r,6+r()*16,.6)])
  let cx = 0, cy = 0
  blobs(S,340,['#3a3124','#433829'],undefined,r => [r()*N,r()*N,8+r()*12,6+r()*9,r()*TAU],.35)
  strokes(S,340*18,2,blades,[.65,.75,.85,.95],(r) => {
    if (r() < 1/18) { cx = r()*N; cy = r()*N }
    const a = r()*TAU, l = 10+r()*26, o = r()*4
    const x = cx+Math.cos(a)*o, y = cy+Math.sin(a)*o, c = (r()-.5)*.5
    return [x,y,Math.cos(a)*l*.5-Math.sin(a)*l*c,Math.sin(a)*l*.5+Math.cos(a)*l*c,Math.cos(a)*l,Math.sin(a)*l]
  })
  return S
}

const LAYERS = [
  () => grassLayer(11,'#5a4a34','#86704e',
    ['#9a8256','#a88e60','#86704a','#b49a68','#766244','#947c52'],
    ['#bc9e60','#a88a52','#c8aa6c','#967a48','#8a7c4a','#d0b478','#7e6a42']),
  () => grassLayer(21,'#433f2d','#625c40',
    ['#8a8259','#7a7a4c','#9a8e60','#6b6a44'],
    ['#6f8040','#7d8c48','#61733a','#8e9655','#a39b60','#56682f','#86904c']),
  () => {
    const A = hex('#7a6248'), B = hex('#a08662'), R = hex('#9a6e4c'), c2 = [0,0,0]
    const pal = ['#8a8378','#a29a8c','#7a7064','#b3a58c','#6e6a62','#9c8a70','#c0b39b'].map(hex)
    const S = surface(31,(u,v,c,x,y) => {
      const n = fbm(u,v,5,5,31), red = fbm(u,v,3,3,32)
      setc(c,A,B,clamp(n*1.6-.3))
      setc(c2,c,R,smooth(.55,.75,red)*.5)
      const k = .9+(ih(x,y+31)-.5)*.16
      let h = .25+.15*n
      wor(u,v,20,20,33)
      const rr = .12+.24*W.id*W.id
      if (W.f1 < rr) {
        const d = 1-(W.f1/rr)**2, p = pal[W.id*97%7|0]
        setc(c,c2,p,smooth(0,.25,d),(.8+.25*d)*k)
        return h+.55*Math.sqrt(d)
      }
      wor(u,v,64,64,34)
      const g = W.f1 < .3 ? 1-(W.f1/.3)**2 : 0, p = pal[W.id*53%7|0]
      setc(c,c2,p,g*.7,k*(.95+.1*g))
      return h+.2*g
    })
    strokes(S,500,1.4,['#a8956a','#8a7a58','#6e5d45'],[.5],r => [r()*N,r()*N,...dir(r,8+r()*18)])
    strokes(S,40,3,['#5a4a3a','#6d5b47'],[.6],r => [r()*N,r()*N,...dir(r,30+r()*50,.3)])
    return S
  },
  () => {
    const A = hex('#868178'), B = hex('#aaa396'), tan = hex('#a69478'), c2 = [0,0,0]
    const S = surface(41,(u,v,c,x,y) => {
      const warp = fbm(u,v,3,3,41), b = v+warp*.06
      const strata = pn(.3,b*16,16,42)*.55+pn(.7,b*44,44,43)*.3+pn(u*64,b*90,64,46)*.15
      wor(u,v,4,7,44,.9)
      const gate = smooth(.3,.6,pn(u*12,v*12,12,47)), e = W.f2-W.f1
      const crack = 1-(1-smooth(0,.035,e))*gate, f1 = W.f1, id = W.id
      wor(u,v,12,20,45)
      const crack2 = 1-(1-smooth(0,.025,W.f2-W.f1))*smooth(.55,.75,pn(u*20,v*20,20,48))
      const grain = ih(x,y+41), fine = fbm(u,v,32,3,49)
      setc(c2,A,B,strata)
      setc(c,c2,tan,smooth(.6,.95,id)*.3,(.88+.2*id)*(.62+.38*crack)*(.82+.18*crack2)*(.9+.2*fine)*(.94+.12*grain))
      return .5+.3*(strata-.5)+.15*(1-f1)+.15*(fine-.5)-.4*(1-crack)-.2*(1-crack2)+.04*grain
    })
    // crustose lichen rosettes
    for (const [n,cols,size] of [[40,['#9ea290','#acb09c','#8f9483'],7],[14,['#a09c62','#aca46e'],5],[6,['#b07a44','#a36c3a'],4],[40,['#4a463d','#55504a'],5]]) {
      const centers = []
      for (let i = 0; i < n; i++) centers.push([S.r()*N,S.r()*N])
      blobs(S,n*12,cols,.6,r => { const [x,y] = pick(r,centers), a = r()*TAU, d = r()*size*1.6, s = size*(.2+r()*.45); return [x+Math.cos(a)*d,y+Math.sin(a)*d,s,s*(.6+r()*.4),r()*TAU] },.6)
    }
    return S
  },
  () => {
    const A = hex('#2f2820'), B = hex('#4a4034')
    const S = surface(51,(u,v,c,x,y) => {
      const n = fbm(u,v,6,4,51)
      setc(c,A,B,n,.9+(ih(x,y+51)-.5)*.2)
      return .2+.2*n
    })
    strokes(S,22000,1.5,['#5f5244','#6c5f50','#54483b','#776a5a','#463d33','#7a7468','#857a6a','#6e5a46'],[.45,.55,.65,.75],r => [r()*N,r()*N,...dir(r,8+r()*14,.15)])
    strokes(S,70,3.5,['#4a3a2c','#5f4c3a','#3a2e24','#6e6256'],[.85],r => [r()*N,r()*N,...dir(r,40+r()*80,.25)])
    blobs(S,10,['#5a3f2a','#6a4a30'],.95,r => [r()*N,r()*N,9+r()*4,17+r()*8,r()*TAU])
    strokes(S,300,1.4,['#6b7040','#7d7a48'],[.6],r => [r()*N,r()*N,...dir(r,10+r()*12,.4)])
    return S
  },
  () => {
    const pal = ['#8a847a','#9a9488','#77726a','#a69e90','#8e8070','#6d6a64','#9a8c76','#7f776a'].map(hex), dA = hex('#4f463a'), dB = hex('#6e6250'), dust = [0,0,0]
    return surface(61,(u,v,c,x,y) => {
      const n = fbm(u,v,6,4,63), g = ih(x,y+61)
      setc(dust,dA,dB,n)
      wor(u,v,28,28,61,.95)
      const rad = .2+.22*W.id, stone = W.id < .62 ? smooth(rad,rad*.6,W.f1) : 0, p = pal[W.id*101%8|0]
      if (stone > 0) {
        setc(c,dust,p,stone,(.78+.35*clamp(1-W.f1/rad))*(.93+.14*g))
        return .15+.6*stone*Math.sqrt(clamp(1-W.f1/rad))+.03*g
      }
      wor(u,v,90,90,62)
      const grit = W.id < .7 ? smooth(.36,.22,W.f1) : 0
      setc(c,dust,pal[W.id*37%8|0],grit*.75,.92+.16*g)
      return .1+.15*n+.18*grit+.04*g
    })
  }
]
let shared = null
function ground() {
  if (shared) { shared.refs++; return shared }
  const L = LAYERS.length, alb = new Uint8Array(N*N*4*L), nrm = new Uint8Array(N*N*4*L)
  for (let l = 0; l < L; l++) {
    const S = LAYERS[l](), c = S.g.getImageData(0,0,N,N).data, hd = S.k.getImageData(0,0,N,N).data
    const o = l*N*N*4, h = new Float32Array(N*N)
    for (let i = 0; i < N*N; i++) h[i] = hd[i*4]/255
    const k = RELIEF[l]/(TILE[l]/N)
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const i = y*N+x, xm = (x+N-1)%N, xp = (x+1)%N, ym = (y+N-1)%N*N, yp = (y+1)%N*N, yy = y*N
      const gx = (h[yy+xp]-h[yy+xm])*2+h[ym+xp]-h[ym+xm]+h[yp+xp]-h[yp+xm]
      const gy = (h[yp+x]-h[ym+x])*2+h[yp+xm]-h[ym+xm]+h[yp+xp]-h[ym+xp]
      const q = o+i*4
      alb[q] = c[i*4]; alb[q+1] = c[i*4+1]; alb[q+2] = c[i*4+2]; alb[q+3] = hd[i*4]
      nrm[q] = clamp(.5+gx*k/8*.25)*255
      nrm[q+1] = clamp(.5+gy*k/8*.25)*255
      nrm[q+2] = clamp(ROUGH[l]+(.5-h[i])*.12)*255
      nrm[q+3] = 255
    }
  }
  const tex = (data,srgb) => {
    const t = new T.DataArrayTexture(data,N,N,L)
    t.format = T.RGBAFormat
    t.wrapS = t.wrapT = T.RepeatWrapping
    t.minFilter = T.LinearMipmapLinearFilter
    t.magFilter = T.LinearFilter
    t.generateMipmaps = true
    t.anisotropy = 8
    if (srgb) t.colorSpace = T.SRGBColorSpace
    t.needsUpdate = true
    return t
  }
  LAT.clear()
  shared = {alb:tex(alb,true),nrm:tex(nrm,false),refs:1}
  return shared
}
function release() {
  if (shared && --shared.refs <= 0) { shared.alb.dispose(); shared.nrm.dispose(); shared = null }
}

// Triplanar tap of one array layer; pert is the world-space height gradient (subtract from the normal).
const TRI = /* glsl */`
uniform highp sampler2DArray gAlb;
uniform highp sampler2DArray gNrm;
void gTri(float L,vec3 p,vec3 dx,vec3 dy,vec3 N,float s,out vec4 a,out vec3 pert,out float rough){
  vec3 b = pow(abs(N),vec3(4.)); b /= b.x+b.y+b.z;
  dx *= s; dy *= s; p *= s;
  a = vec4(0.); pert = vec3(0.); rough = 0.;
  vec4 t, q; vec2 g;
  if (b.x > .02) {
    t = textureGrad(gAlb,vec3(p.zy,L),dx.zy,dy.zy); q = textureGrad(gNrm,vec3(p.zy,L),dx.zy,dy.zy);
    g = q.rg*4.-2.; a += b.x*t; pert += b.x*vec3(0.,g.y,g.x); rough += b.x*q.b;
  }
  if (b.y > .02) {
    t = textureGrad(gAlb,vec3(p.xz,L),dx.xz,dy.xz); q = textureGrad(gNrm,vec3(p.xz,L),dx.xz,dy.xz);
    g = q.rg*4.-2.; a += b.y*t; pert += b.y*vec3(g.x,0.,g.y); rough += b.y*q.b;
  }
  if (b.z > .02) {
    t = textureGrad(gAlb,vec3(p.xy,L),dx.xy,dy.xy); q = textureGrad(gNrm,vec3(p.xy,L),dx.xy,dy.xy);
    g = q.rg*4.-2.; a += b.z*t; pert += b.z*vec3(g.x,g.y,0.); rough += b.z*q.b;
  }
}`

// ---------- terrain material ----------

export function terrainMaterial(season) {
  const G = ground()
  const white = new T.DataTexture(new Uint8Array([255,255,255,255]),1,1)
  white.needsUpdate = true
  const u = {
    gAlb:{value:G.alb}, gNrm:{value:G.nrm},
    gTint:{value:white}, gTintR:{value:new T.Vector4(0,0,1,0)}
  }
  const material = new T.MeshStandardMaterial({roughness:1,metalness:0})
  material.onBeforeCompile = s => {
    Object.assign(s.uniforms,u,season)
    s.vertexShader = s.vertexShader
      .replace('#include <common>',`#include <common>
attribute float road;
attribute float canopy;
attribute float cut;
${snowGLSL}
varying vec3 gP;
varying vec3 gN;
varying float gRoad;
varying float gCan;
varying float gCut;
varying float gBank;`)
      .replace('#include <begin_vertex>',`#include <begin_vertex>
gBank = smoothstep(.08,.44,road)*(1.-smoothstep(.48,.92,road));
gBank *= snowCover((modelMatrix*vec4(position,1.)).xyz,normal.y);
transformed.y += seasonSnow.z*gBank;`)
      .replace('#include <worldpos_vertex>',`#include <worldpos_vertex>
gP = (modelMatrix*vec4(transformed,1.)).xyz;
gN = normalize(mat3(modelMatrix)*objectNormal);
gRoad = road;
gCan = canopy;
gCut = cut;`)
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>',`#include <common>
${NOISE}
${TRI}
${groundSeasonGLSL}
${snowGLSL}
uniform sampler2D gTint;
uniform vec4 gTintR;
varying vec3 gP;
varying vec3 gN;
varying float gRoad;
varying float gCan;
varying float gCut;
varying float gBank;
const float gS[6] = float[6](${TILE.map(t => t.toFixed(2)).join(',')});`)
      .replace('#include <map_fragment>',`
vec3 gNw = normalize(gN);
vec2 xz = gP.xz;
float gD = distance(gP,cameraPosition);
float zSteep = 1.-gNw.y, zCan = gCan, zRoad = gRoad;
${ZONES}
// Road cuts alternate between raw tan-brown dirt banks and fractured rock faces.
float zCutBank = gCut*smoothstep(.08,.2,zSteep), zCutRock = smoothstep(.42,.58,gV(xz/38.+vec2(13,2)));
zRock = max(zRock,zCutBank*zCutRock);
zDirt = max(zDirt,zCutBank*(1.-zCutRock));
float w[6];
w[0] = 1.-zGreen; w[1] = zGreen;
for (int i = 0; i < 2; i++) w[i] *= 1.-zDirt;
w[2] = zDirt;
for (int i = 0; i < 3; i++) w[i] *= 1.-zNeed;
w[4] = zNeed;
for (int i = 0; i < 6; i++) w[i] *= 1.-zRock;
w[3] = zRock;
for (int i = 0; i < 6; i++) w[i] *= 1.-zSh;
w[5] = zSh;
// anti-tiling: second, rotated + rescaled tap, chosen by low-frequency noise
const mat2 gR = mat2(.8,-.6,.6,.8);
float gT = smoothstep(.35,.65,gV(xz*.09+vec2(11,4)));
vec2 gDx = dFdx(xz), gDy = dFdy(xz);
vec3 gPdx = dFdx(gP), gPdy = dFdy(gP);
vec4 A[6]; vec4 Q[6];
float gMax = 0.;
for (int i = 0; i < 6; i++) {
  A[i] = vec4(0.); Q[i] = vec4(0.);
  if (w[i] < .003) continue;
  float L = float(i), s = 1./gS[i];
  if (i == 3) {
    vec3 pt; float rr;
    gTri(3.,gP,gPdx,gPdy,gNw,s,A[i],pt,rr);
    Q[i] = vec4(pt,rr);
  } else {
    if (gT < .98) {
      vec2 uv = xz*s;
      vec4 q = textureGrad(gNrm,vec3(uv,L),gDx*s,gDy*s);
      vec2 g = q.rg*4.-2.;
      A[i] += (1.-gT)*textureGrad(gAlb,vec3(uv,L),gDx*s,gDy*s);
      Q[i] += (1.-gT)*vec4(g.x,0.,g.y,q.b);
    }
    if (gT > .02) {
      float s2 = s*.73;
      vec2 uv = gR*xz*s2+.37;
      vec4 q = textureGrad(gNrm,vec3(uv,L),gR*gDx*s2,gR*gDy*s2);
      vec2 g = transpose(gR)*(q.rg*4.-2.);
      A[i] += gT*textureGrad(gAlb,vec3(uv,L),gR*gDx*s2,gR*gDy*s2);
      Q[i] += gT*vec4(g.x,0.,g.y,q.b);
    }
  }
  gMax = max(gMax,w[i]+A[i].a*.5);
}
// height-based blend: the taller material wins at transitions, softer with distance
float gDepth = mix(.12,.45,smoothstep(15.,150.,gD)), gTot = 0.;
vec4 gA = vec4(0.), gQ = vec4(0.);
for (int i = 0; i < 6; i++) {
  if (w[i] < .003) continue;
  float b = max(w[i]+A[i].a*.5-gMax+gDepth,0.);
  gA += A[i]*b; gQ += Q[i]*b; gTot += b;
}
gA /= gTot; gQ /= gTot;
vec3 gCol = gA.rgb;
float m1 = gV(xz*.017+vec2(7,1)), m2 = gV(xz*.063+vec2(2,9)), m3 = gV(xz*.23+vec2(5,3));
gCol *= .74+.26*m1+.16*m2+.1*m3;
gCol = mix(gCol,gCol*vec3(1.1,.98,.82),smoothstep(.45,.85,m2)*.6*(w[0]+w[1]+w[2]));
gCol = mix(gCol,gCol*vec3(.92,.98,1.06),smoothstep(.5,.9,m1)*.5*w[3]);
gCol *= mix(.6,1.,smoothstep(.05,.65,gA.a));
gCol *= 1.-.28*smoothstep(.3,1.,zCan);
if (gTintR.w > .5) {
  vec2 tu = (xz-gTintR.xy)*gTintR.z;
  float inside = smoothstep(0.,.01,min(min(tu.x,tu.y),min(1.-tu.x,1.-tu.y)));
  vec3 tc = texture(gTint,tu,1.5).rgb;
  float lc = dot(gCol,vec3(.3,.59,.11)), lt = dot(tc,vec3(.3,.59,.11))+1e-3;
  vec3 tcol = mix(gCol,tc*(lc/lt),.3);
  tcol = mix(tcol,tc,smoothstep(30.,150.,gD)*.85);
  gCol = mix(gCol,tcol,inside);
}
float gPave = smoothstep(.85,.95,zRoad);
float gSnow = max(snowCover(gP,gNw.y),smoothstep(.02,.4,gBank)*smoothstep(0.,.12,seasonSnow.z))*(1.-gPave);
vec3 gSnowColor = vec3(.83,.88,.92)*(1.-.24*zCan)*(.93+.07*gQ.w);
gCol = mix(mix(dryGround(gCol),vec3(.085),gPave),gSnowColor,gSnow);
float gRough = mix(mix(gQ.w,.85,gPave),.9,gSnow);
vec3 gPert = gQ.xyz*mix(1.25,.35,smoothstep(8.,120.,gD))*(1.-gPave)*(1.-.78*gSnow);
diffuseColor.rgb *= gCol;`)
      .replace('#include <roughnessmap_fragment>','float roughnessFactor = roughness*gRough;')
      .replace('#include <normal_fragment_begin>',`#include <normal_fragment_begin>
normal = normalize((viewMatrix*vec4(normalize(gNw-gPert),0.)).xyz);`)
      .replace('#include <lights_fragment_end>',`#include <lights_fragment_end>
reflectedLight.indirectSpecular *= .5;`)
  }
  material.customProgramCacheKey = () => 'velo-terrain'
  material.userData.setTint = (texture,originX=0,originZ=0,size=1) => {
    if (!texture) { u.gTint.value = white; u.gTintR.value.w = 0; return }
    if (texture.colorSpace === T.NoColorSpace) { texture.colorSpace = T.SRGBColorSpace; texture.needsUpdate = true }
    u.gTint.value = texture
    u.gTintR.value.set(originX,originZ,1/size,1)
  }
  material.addEventListener('dispose',() => { white.dispose(); release() })
  return material
}

// ---------- cover atlas ----------

const AS = 2048, CS = 512
const CELL = {dry:0,dryHeads:1,green:2,mixed:3,lupine:4,paintbrush:5,aster:6,sprig:7,sage:8,sageBloom:9,needles:10,sticks:11,cones:12,leaves:13}
const cellRect = c => [(c%4)*CS,(c>>2)*CS,CS,CS]

function blade(g,bx,by,a,len,wid,bend,c0,c1,k) {
  const sx = Math.sin(a), sy = -Math.cos(a), mx = bx+sx*len*.55, my = by+sy*len*.55
  const tx = mx+Math.sin(a+bend)*len*.47, ty = my-Math.cos(a+bend)*len*.47
  const px = -sy*wid/2, py = sx*wid/2
  const gr = g.createLinearGradient(bx,by,tx,ty)
  gr.addColorStop(0,css(c0,k*.75)); gr.addColorStop(.45,css(c0,k)); gr.addColorStop(1,css(c1,k*1.05))
  g.fillStyle = gr
  g.beginPath()
  g.moveTo(bx-px,by-py)
  g.quadraticCurveTo(mx-px*.55,my-py*.55,tx,ty)
  g.quadraticCurveTo(mx+px*.55,my+py*.55,bx+px,by+py)
  g.closePath()
  g.fill()
  return [tx,ty,a+bend]
}

function tuft(g,r,c,o) {
  const [x0,y0,w,h] = cellRect(c)
  g.save(); g.beginPath(); g.rect(x0,y0,w,h); g.clip()
  const list = []
  for (let i = 0; i < o.n; i++) list.push({z:r(),side:r()*2-1})
  list.sort((a,b) => a.z-b.z)
  for (const b of list) {
    const bx = x0+w/2+b.side*w*o.base+(r()-.5)*w*.04, by = y0+h-2
    const a = b.side*o.spread*(.3+.7*r())+(r()-.5)*.18
    const len = h*(o.min+r()*(o.max-o.min))*(1-.28*Math.abs(b.side))
    const bend = Math.sign(a)*(.08+r()*o.droop)
    const [c0,c1] = pick(r,o.pal).map(hex)
    const [tx,ty,ta] = blade(g,bx,by,a,len,o.wid*(.7+.6*r()),bend,c0,c1,.6+.5*b.z)
    if (o.heads && r() < o.heads) {
      g.fillStyle = css(hex(pick(r,['#c8b07c','#b89c66','#d4bd8a'])),.8+.4*b.z)
      for (let j = 0; j < 7; j++) {
        const d = j*7, x = tx+Math.sin(ta)*d*.3-Math.sin(ta)*8, y = ty-Math.cos(ta)*d*.3+j*6+4
        g.beginPath(); g.ellipse(x+(j%2 ? 3 : -3),y,2.6,6,(j%2 ? .5 : -.5)+ta,0,TAU); g.fill()
      }
    }
  }
  g.restore()
}

function flowers(g,r,c,o) {
  const [x0,y0,w,h] = cellRect(c)
  g.save(); g.beginPath(); g.rect(x0,y0,w,h); g.clip()
  // foliage underneath
  for (let i = 0; i < o.leaves; i++) {
    const side = r()*2-1
    blade(g,x0+w/2+side*w*.15,y0+h-2,side*.9,h*(.15+r()*.25),8+r()*6,side*.3,hex(o.leaf[0]),hex(o.leaf[1]),.6+.5*r())
  }
  for (let s = 0; s < o.stems; s++) {
    const side = r()*2-1, bx = x0+w/2+side*w*.22, by = y0+h-2
    const top = y0+h*(.06+r()*.3), tx = bx+side*w*.12+(r()-.5)*20
    g.strokeStyle = css(hex(o.leaf[0]),.8); g.lineWidth = 3; g.lineCap = 'round'
    g.beginPath(); g.moveTo(bx,by); g.quadraticCurveTo(bx,(by+top)/2,tx,top); g.stroke()
    o.head(g,r,tx,top,by)
  }
  g.restore()
}

function sage(g,r,c,bloom) {
  const [x0,y0,w,h] = cellRect(c)
  g.save(); g.beginPath(); g.rect(x0,y0,w,h); g.clip()
  const cx = x0+w/2, cy = y0+h*.48, rx = w*.45, ry = h*.4
  g.lineCap = 'round'
  const ends = []
  for (let i = 0; i < 9; i++) {
    const side = r()*2-1, ex = cx+side*rx*.8, ey = cy-ry*(.1+r()*.7)
    g.strokeStyle = css(hex(pick(r,['#5d5246','#6b6050','#4c4339'])))
    g.lineWidth = 7
    g.beginPath(); g.moveTo(cx+side*12,y0+h-2); g.quadraticCurveTo(cx+side*rx*.2,cy+ry*.4,ex,ey); g.stroke()
    g.lineWidth = 3
    for (let j = 0; j < 3; j++) {
      const t = .4+r()*.5, bx = cx+side*rx*.4*t, by = cy+ry*.6*(1-t)
      const fx = bx+(r()-.5)*rx*.7, fy = by-r()*ry*.6
      g.beginPath(); g.moveTo(bx,by); g.lineTo(fx,fy); g.stroke()
      ends.push([fx,fy])
    }
    ends.push([ex,ey])
  }
  const pal = ['#7f8670','#8c9379','#6f7762','#99a085','#646c58','#868a6c'].map(hex)
  for (let i = 0; i < 2600; i++) {
    const [ex,ey] = pick(r,ends), a = r()*TAU, d = Math.pow(r(),.7)*44
    const x = ex+Math.cos(a)*d, y = ey+Math.sin(a)*d*.8
    const q = ((x-cx)/rx)**2+((y-cy)/ry)**2
    if (q > 1.05) continue
    const lit = clamp(.62+.45*(cy+ry-y)/(2*ry)+.15*r()-.25*Math.max(0,.4-q))
    g.fillStyle = css(pick(r,pal),lit)
    g.beginPath(); g.ellipse(x,y,2.5+r()*3,4+r()*4,r()*TAU,0,TAU); g.fill()
  }
  // flowering variant is rubber rabbitbrush: grey-green stems under dense yellow late-summer heads
  if (bloom) for (let i = 0; i < 420; i++) {
    const a = r()*TAU, d = Math.sqrt(r()), x = cx+Math.cos(a)*rx*.85*d, y = cy-ry*(.35+.55*(1-d))+Math.sin(a)*ry*.18
    g.fillStyle = css(hex(pick(r,['#e2b62e','#d6a822','#ecc848','#c89a1e','#f0d25a'])),.85+.3*r())
    g.beginPath(); g.ellipse(x,y,4+r()*4,3+r()*3,r()*TAU,0,TAU); g.fill()
  }
  g.restore()
}

function litter(g,r,c,o) {
  const [x0,y0,w,h] = cellRect(c), cx = x0+w/2, cy = y0+h/2
  g.save(); g.beginPath(); g.rect(x0,y0,w,h); g.clip()
  const inside = (x,y) => {
    const a = Math.atan2(y-cy,x-cx), d = Math.hypot(x-cx,y-cy)/(w*.44)
    return d < .55+.35*Math.sin(a*3+1.3)*.5+.25*Math.sin(a*5)*.5+.2
  }
  o(g,r,x0,y0,w,h,inside)
  g.restore()
}

function needleStrokes(g,r,x0,y0,w,h,inside,n) {
  g.lineCap = 'round'
  for (let i = 0; i < n; i++) {
    const x = x0+r()*w, y = y0+r()*h
    if (!inside(x,y)) continue
    const a = r()*TAU, l = 12+r()*18
    g.strokeStyle = css(hex(pick(r,['#5f5244','#6c5f50','#54483b','#776a5a','#463d33','#857a6a','#6e5a46'])))
    g.lineWidth = 2+r()
    g.beginPath(); g.moveTo(x,y); g.lineTo(x+Math.cos(a)*l,y+Math.sin(a)*l); g.stroke()
  }
}

function stick(g,r,x,y,a,len,wid) {
  g.lineCap = 'round'
  const pts = [[x,y]]
  for (let i = 1; i <= 6; i++) { a += (r()-.5)*.25; pts.push([pts[i-1][0]+Math.cos(a)*len/6,pts[i-1][1]+Math.sin(a)*len/6]) }
  for (const [col,dw,oy] of [['rgba(40,32,26,.45)',1.25,1.5],[pick(r,['#6e6256','#5f4c3a','#7d6f60']),1,0],['#9a8c7a',.3,-wid*.2]]) {
    g.strokeStyle = col; g.lineWidth = wid*dw
    g.beginPath(); g.moveTo(pts[0][0],pts[0][1]+oy)
    for (const p of pts) g.lineTo(p[0],p[1]+oy)
    g.stroke()
  }
  return pts
}

function paintAtlas() {
  const r = rng(4242)
  const [A,g] = canvas(AS)
  const DRY = [['#8a7244','#d4b67a'],['#94784a','#c8a86c'],['#7a6a40','#bca064'],['#9a8050','#dcc08a'],['#7a7244','#b4a468']]
  const GREEN = [['#3f5026','#7d8c48'],['#4a5a2c','#8e9a55'],['#3a4a24','#6f8040'],['#56602f','#a39b60'],['#455428','#86904c']]
  tuft(g,r,CELL.dry,{n:150,base:.06,spread:.55,min:.55,max:.98,droop:.35,wid:7,pal:DRY})
  tuft(g,r,CELL.dryHeads,{n:110,base:.07,spread:.5,min:.6,max:.98,droop:.3,wid:6,pal:DRY,heads:.35})
  tuft(g,r,CELL.green,{n:170,base:.07,spread:.6,min:.45,max:.9,droop:.45,wid:8,pal:GREEN})
  tuft(g,r,CELL.mixed,{n:160,base:.07,spread:.6,min:.45,max:.95,droop:.4,wid:7,pal:[...GREEN.slice(0,3),...DRY.slice(0,3)]})
  tuft(g,r,CELL.sprig,{n:90,base:.1,spread:.8,min:.3,max:.6,droop:.5,wid:6,pal:[...GREEN.slice(2),...DRY]})
  flowers(g,r,CELL.lupine,{leaves:30,stems:5,leaf:['#4f6a3a','#7a8f62'],head:(g,r,x,y,by) => {
    for (let j = 0; j < 22; j++) {
      const t = j/22, yy = y+(1-t)*(by-y)*.4, s = 9*(1-t*.6)
      g.fillStyle = css(hex(pick(r,t > .8 ? ['#8f86c8','#a59bd6'] : ['#5b4fa8','#6a5cb8','#4a3f8f','#7466c0'])),.85+.3*r())
      g.beginPath(); g.ellipse(x+(j%2 ? s*.7 : -s*.7),yy,s,s*.7,0,0,TAU); g.fill()
    }
  }})
  flowers(g,r,CELL.paintbrush,{leaves:24,stems:6,leaf:['#4d5e35','#71804a'],head:(g,r,x,y) => {
    for (let j = 0; j < 16; j++) {
      g.fillStyle = css(hex(pick(r,['#c8402a','#d85a34','#b3322a','#e07040'])),.85+.3*r())
      g.beginPath(); g.ellipse(x+(r()-.5)*22,y+j*4.5,7+r()*4,10+r()*5,(r()-.5),0,TAU); g.fill()
    }
  }})
  flowers(g,r,CELL.aster,{leaves:20,stems:9,leaf:['#4a5a32','#6f7c48'],head:(g,r,x,y) => {
    for (let j = 0; j < 12; j++) {
      const a = j/12*TAU
      g.fillStyle = css(hex(pick(r,['#a294d0','#b3a8dc','#9484c4'])))
      g.beginPath(); g.ellipse(x+Math.cos(a)*9,y+Math.sin(a)*6,7,2.6,a,0,TAU); g.fill()
    }
    g.fillStyle = '#d4a52c'; g.beginPath(); g.arc(x,y,5,0,TAU); g.fill()
  }})
  sage(g,r,CELL.sage,false)
  sage(g,r,CELL.sageBloom,true)
  litter(g,r,CELL.needles,(g,r,x0,y0,w,h,inside) => {
    needleStrokes(g,r,x0,y0,w,h,inside,2600)
    for (let i = 0; i < 3; i++) stick(g,r,x0+w*(.2+r()*.6),y0+h*(.2+r()*.6),r()*TAU,60+r()*80,4+r()*3)
  })
  litter(g,r,CELL.sticks,(g,r,x0,y0,w,h,inside) => {
    needleStrokes(g,r,x0,y0,w,h,inside,500)
    for (let i = 0; i < 3; i++) {
      const pts = stick(g,r,x0+w*.1+r()*w*.2,y0+h*(.2+r()*.6),(r()-.5)*.8,w*(.6+r()*.25),9+r()*6)
      for (let j = 1; j < 5; j++) if (r() < .6) stick(g,r,pts[j][0],pts[j][1],(r()-.5)*2.4,40+r()*60,3+r()*2)
    }
  })
  litter(g,r,CELL.cones,(g,r,x0,y0,w,h,inside) => {
    needleStrokes(g,r,x0,y0,w,h,inside,1400)
    for (let i = 0; i < 4; i++) {
      const x = x0+w*(.25+r()*.5), y = y0+h*(.25+r()*.5), a = r()*TAU
      g.save(); g.translate(x,y); g.rotate(a)
      g.fillStyle = 'rgba(30,22,15,.5)'; g.beginPath(); g.ellipse(4,5,17,32,0,0,TAU); g.fill()
      g.fillStyle = '#5a3f2a'; g.beginPath(); g.ellipse(0,0,15,30,0,0,TAU); g.fill()
      for (let j = -24; j < 26; j += 7) for (let k = -10; k <= 10; k += 7) {
        g.fillStyle = css(hex(pick(r,['#7a5838','#8a6844','#6a4a30'])))
        g.beginPath(); g.ellipse(k*(1-Math.abs(j)/34),j,4.5,3,0,0,TAU); g.fill()
      }
      g.restore()
    }
  })
  litter(g,r,CELL.leaves,(g,r,x0,y0,w,h,inside) => {
    needleStrokes(g,r,x0,y0,w,h,inside,300)
    for (let i = 0; i < 70; i++) {
      const x = x0+r()*w, y = y0+r()*h
      if (!inside(x,y)) continue
      const a = r()*TAU, s = 12+r()*8
      g.save(); g.translate(x,y); g.rotate(a)
      g.fillStyle = css(hex(pick(r,['#c7a043','#b8802f','#8f6a35','#a59a4a','#a4562c','#7a6a3a'])),.8+.3*r())
      g.beginPath(); g.ellipse(0,0,s,s*.85,0,0,TAU); g.fill()
      g.strokeStyle = 'rgba(60,45,25,.6)'; g.lineWidth = 1.2
      g.beginPath(); g.moveTo(-s,0); g.lineTo(s*1.4,0); g.stroke()
      g.restore()
    }
  })
  // bleed colors under transparent texels so filtering doesn't fringe dark
  const [B,b] = canvas(AS)
  b.fillStyle = '#5a5236'
  b.fillRect(0,0,AS,AS)
  for (const f of ['blur(12px)','blur(4px)','blur(1px)']) { b.filter = f; b.drawImage(A,0,0); b.drawImage(A,0,0) }
  b.filter = 'none'
  b.drawImage(A,0,0)
  const color = b.getImageData(0,0,AS,AS).data, alpha = g.getImageData(0,0,AS,AS).data
  const data = new Uint8Array(AS*AS*4)
  for (let i = 0; i < data.length; i += 4) {
    data[i] = color[i]; data[i+1] = color[i+1]; data[i+2] = color[i+2]; data[i+3] = alpha[i+3]
  }
  const tex = new T.DataTexture(data,AS,AS,T.RGBAFormat)
  tex.mipmaps = mipChain(data)
  tex.generateMipmaps = false
  tex.minFilter = T.LinearMipmapLinearFilter
  tex.magFilter = T.LinearFilter
  tex.colorSpace = T.SRGBColorSpace
  tex.anisotropy = 4
  tex.needsUpdate = true
  return tex
}

// Per-cell coverage-preserving mips so thin alpha-tested blades don't vanish with distance.
function mipChain(data) {
  const levels = [{data,width:AS,height:AS}]
  const cover = (d,s,c) => {
    const [x0,y0] = cellRect(c).map(v => v*s/AS), cs = s/4
    let n = 0
    for (let y = y0; y < y0+cs; y++) for (let x = x0; x < x0+cs; x++) if (d[(y*s+x)*4+3] > 127) n++
    return n/(cs*cs)
  }
  const target = Array.from({length:16},(_,c) => cover(data,AS,c))
  let src = data, s = AS
  while (s > 1) {
    const h = s>>1, dst = new Uint8Array(h*h*4)
    for (let y = 0; y < h; y++) for (let x = 0; x < h; x++) {
      const o = (y*h+x)*4
      let a = 0, wr = 0, wg = 0, wb = 0, wt = 0
      for (let q = 0; q < 4; q++) {
        const i = ((y*2+(q>>1))*s+x*2+(q&1))*4, wgt = src[i+3]+2
        a += src[i+3]; wr += src[i]*wgt; wg += src[i+1]*wgt; wb += src[i+2]*wgt; wt += wgt
      }
      dst[o] = wr/wt; dst[o+1] = wg/wt; dst[o+2] = wb/wt; dst[o+3] = a/4
    }
    if (h >= 4) for (let c = 0; c < 16; c++) {
      const [x0,y0] = cellRect(c).map(v => v*h/AS), cs = h/4, hist = new Uint32Array(256)
      for (let y = y0; y < y0+cs; y++) for (let x = x0; x < x0+cs; x++) hist[dst[(y*h+x)*4+3]]++
      let need = target[c]*cs*cs, t = 255
      while (t > 1 && need > 0) need -= hist[t--]
      const k = clamp(127.5/Math.max(t,1),1,3)
      if (k > 1) for (let y = y0; y < y0+cs; y++) for (let x = x0; x < x0+cs; x++) {
        const i = (y*h+x)*4+3
        dst[i] = Math.min(255,dst[i]*k)
      }
    }
    levels.push({data:dst,width:h,height:h})
    src = dst
    s = h
  }
  return levels
}

// ---------- cover geometry ----------

function builder() {
  const p = [], n = [], u = [], c = [], w = [], ix = []
  return {
    get count() { return p.length/3 },
    vert(x,y,z,nx,ny,nz,s,t,ao,wind) { p.push(x,y,z); n.push(nx,ny,nz); u.push(s,t); c.push(ao,ao,ao); w.push(wind) },
    quad(a) { ix.push(a,a+1,a+3,a,a+3,a+2) },
    build() {
      const g = new T.BufferGeometry()
      g.setAttribute('position',new T.Float32BufferAttribute(p,3))
      g.setAttribute('normal',new T.Float32BufferAttribute(n,3))
      g.setAttribute('uv',new T.Float32BufferAttribute(u,2))
      g.setAttribute('color',new T.Float32BufferAttribute(c,3))
      g.setAttribute('aWind',new T.Float32BufferAttribute(w,1))
      g.setIndex(ix)
      g.boundingSphere = new T.Sphere(new T.Vector3(),2)
      return g
    }
  }
}

// vertical card: bottom-center o, width direction (dx,dz), tilt outward t; normals bent around c
function card(m,ox,oy,oz,dx,dz,wid,hgt,tilt,rows,c,windK) {
  const ux = -dz, uz = dx
  for (let j = 0; j <= rows; j++) {
    const v = j/rows, b = m.count
    for (let i = 0; i < 2; i++) {
      const s = i-.5, flare = 1+.18*v
      const x = ox+dx*s*wid*flare+ux*tilt*v*hgt, y = oy+v*hgt*(1-tilt*.3), z = oz+dz*s*wid*flare+uz*tilt*v*hgt
      const nx = x-c[0], ny = (y-c[1])*.6+.9, nz = z-c[2], l = Math.hypot(nx,ny,nz)
      m.vert(x,y,z,nx/l,ny/l,nz/l,i,1-v,.35+.65*Math.pow(clamp(y/c[3]),.7),Math.pow(v,1.5)*windK)
    }
    if (j < rows) m.quad(b)
  }
}

function tuftGeo() {
  const m = builder()
  for (let k = 0; k < 3; k++) { const a = k*Math.PI/3+.3; card(m,0,0,0,Math.cos(a),Math.sin(a),1,1,0,2,[0,-.2,0,1],1) }
  return m.build()
}

function sageGeo() {
  const m = builder(), r = rng(77), C = [0,.15,0,.9]
  for (let k = 0; k < 3; k++) { const a = k*Math.PI/3+.2; card(m,0,0,0,Math.cos(a),Math.sin(a),1.1,.85,0,2,C,.25) }
  for (let k = 0; k < 8; k++) {
    const a = k/8*TAU+r()*.4, d = .22+r()*.1, x = Math.cos(a)*d, z = Math.sin(a)*d
    card(m,x,.05+r()*.1,z,-Math.sin(a),Math.cos(a),.75,.55+r()*.15,.35+r()*.2,1,C,.25)
  }
  return m.build()
}

function flatGeo() {
  const m = builder()
  m.vert(-.5,0,-.5,0,1,0,0,0,1,0); m.vert(.5,0,-.5,0,1,0,1,0,1,0)
  m.vert(-.5,0,.5,0,1,0,0,1,1,0); m.vert(.5,0,.5,0,1,0,1,1,1,0)
  m.quad(0)
  return m.build()
}

const ih3 = (x,y,z) => ih(x+Math.imul(z,1013904223),y)
const vn3 = (x,y,z) => {
  const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z)
  let f = 0
  for (let k = 0; k < 8; k++) {
    const dx = k&1, dy = k>>1&1, dz = k>>2
    const wx = dx ? x-ix : 1-(x-ix), wy = dy ? y-iy : 1-(y-iy), wz = dz ? z-iz : 1-(z-iz)
    const s = t => t*t*(3-2*t)
    f += ih3(ix+dx,iy+dy,iz+dz)*s(wx)*s(wy)*s(wz)
  }
  return f
}

function rockGeo(detail) {
  const src = new T.IcosahedronGeometry(1,detail), sp = src.attributes.position, r = rng(9)
  const planes = []
  for (let i = 0; i < 15; i++) {
    const z = r()*2-1, a = r()*TAU, s = Math.sqrt(1-z*z)
    planes.push([Math.cos(a)*s,z,Math.sin(a)*s,.55+r()*.3])
  }
  const map = new Map(), pos = [], index = []
  for (let i = 0; i < sp.count; i++) {
    const x = sp.getX(i), y = sp.getY(i), z = sp.getZ(i), key = `${Math.round(x*1e4)},${Math.round(y*1e4)},${Math.round(z*1e4)}`
    let j = map.get(key)
    if (j === undefined) {
      const rad = 1+.25*(vn3(x*1.4+5,y*1.4,z*1.4)-.5)+.06*(vn3(x*4,y*4+9,z*4)-.5)
      let px = x*rad, py = y*rad, pz = z*rad
      for (const [nx,ny,nz,d] of planes) {
        const l = Math.hypot(nx,ny,nz), e = (px*nx+py*ny+pz*nz)/l-d
        if (e > 0) { px -= nx/l*e; py -= ny/l*e; pz -= nz/l*e }
      }
      py *= .62
      if (py < -.3) py = -.3+(py+.3)*.25
      j = pos.length/3
      pos.push(px,py,pz)
      map.set(key,j)
    }
    index.push(j)
  }
  src.dispose()
  const g = new T.BufferGeometry()
  g.setAttribute('position',new T.Float32BufferAttribute(pos,3))
  g.setIndex(index)
  g.computeVertexNormals()
  g.boundingSphere = new T.Sphere(new T.Vector3(),2)
  return g
}

// ---------- cover materials ----------

const DITHER = 'float cN = fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))));\nif (cN < vOut || cN >= vIn) discard;'

function fadeVertex(s,u,extra='') {
  Object.assign(s.uniforms,u)
  s.vertexShader = s.vertexShader
    .replace('#include <common>',`#include <common>
uniform float cTime;
uniform vec4 cOut;
uniform vec2 cIn;
varying float vOut;
varying float vIn;
${extra}`)
    .replace('#include <begin_vertex>',`#include <begin_vertex>
vec4 cB = modelMatrix*instanceMatrix*vec4(0.,0.,0.,1.);
float cSz = length(instanceMatrix[1].xyz);
float cD = distance(cB.xyz,cameraPosition);
vOut = smoothstep(cOut.x,cOut.y+cSz*cOut.z,cD);
vIn = cIn.y > 0. ? smoothstep(cIn.x,cIn.y,cD) : 2.;
transformed.y *= 1.-vOut*cOut.w;`)
}

function cardMaterial(atlas,time,out,season,depth=false) {
  const u = {cTime:time,cOut:{value:new T.Vector4(...out)},cIn:{value:new T.Vector2(0,0)}}
  const mat = depth
    ? new T.MeshDepthMaterial({map:atlas,alphaTest:.5,depthPacking:T.RGBADepthPacking})
    : new T.MeshStandardMaterial({map:atlas,vertexColors:true,alphaTest:.5,alphaToCoverage:true,side:T.DoubleSide,roughness:.9,metalness:0})
  mat.onBeforeCompile = s => {
    fadeVertex(s,{...u,...season},`attribute vec2 aCell;
attribute float aWind;
varying float cSnowHide;
${snowGLSL}`)
    s.vertexShader = s.vertexShader.replace('vOut = smoothstep',`cSnowHide = 1.-step(
  snowCover(cB.xyz,1.)*.97,fract(sin(dot(cB.xz,vec2(.127,.419)))*4375.13));
vOut = smoothstep`)
    s.vertexShader = s.vertexShader
      .replace('#include <uv_vertex>',`#include <uv_vertex>
vMapUv = aCell+1./${AS}.+uv*(.25-2./${AS}.);`)
      .replace('#include <project_vertex>',`
vec4 mvPosition = instanceMatrix*vec4(transformed,1.);
float cPh = dot(cB.xz,vec2(.21,.17));
float cG = .55+.45*sin(dot(cB.xz,vec2(.09,.05))-cTime*1.6);
vec2 cW = vec2(sin(cTime*1.7+cPh)+.4*sin(cTime*3.9+cPh*2.3)+.6,.6*cos(cTime*1.3+cPh*1.4))*.05*cG;
mvPosition.xz += cW*aWind*cSz;
mvPosition = modelViewMatrix*mvPosition;
gl_Position = projectionMatrix*mvPosition;`)
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>',`#include <common>
varying float vOut;
varying float vIn;
varying float cSnowHide;
${groundSeasonGLSL}`)
      .replace('#include <clipping_planes_fragment>','#include <clipping_planes_fragment>\nif (cSnowHide > .5) discard;\n'+DITHER)
    if (depth) return
    s.fragmentShader = s.fragmentShader
      .replace('#include <color_fragment>','#include <color_fragment>\ndiffuseColor.rgb = dryGround(diffuseColor.rgb);')
      .replace('#include <normal_fragment_begin>',`#include <normal_fragment_begin>
#ifdef DOUBLE_SIDED
normal *= faceDirection;
#endif`)
      .replace('#include <lights_fragment_end>',`#include <lights_fragment_end>
reflectedLight.directSpecular *= .2;
reflectedLight.indirectSpecular *= .3;
#if NUM_DIR_LIGHTS > 0
{
  vec3 tL = directionalLights[0].direction;
  float tB = pow(saturate(dot(-geometryViewDir,tL)),3.);
  vec3 tT = mix(diffuseColor.rgb,diffuseColor.rgb*diffuseColor.rgb*4.,.6);
  reflectedLight.directDiffuse += tT*directionalLights[0].color*RECIPROCAL_PI*(tB*.9+.1)*saturate(.7-.5*dot(normal,tL));
}
#endif`)
  }
  mat.customProgramCacheKey = () => depth ? 'velo-card-depth' : 'velo-card'
  mat.userData.u = u
  return mat
}

function rockMaterial(G,out,fadeIn) {
  const u = {cTime:{value:0},cOut:{value:new T.Vector4(...out)},cIn:{value:new T.Vector2(...(fadeIn||[0,0]))},gAlb:{value:G.alb},gNrm:{value:G.nrm}}
  const mat = new T.MeshStandardMaterial({roughness:1,metalness:0})
  mat.onBeforeCompile = s => {
    fadeVertex(s,u,'varying vec3 rP;\nvarying vec3 rN;\nvarying float rY;')
    s.vertexShader = s.vertexShader
      .replace('#include <worldpos_vertex>',`#include <worldpos_vertex>
rP = (modelMatrix*instanceMatrix*vec4(transformed,1.)).xyz;
rN = transformedNormal*mat3(viewMatrix);
rY = position.y;`)
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>',`#include <common>
${TRI}
varying float vOut;
varying float vIn;
varying vec3 rP;
varying vec3 rN;
varying float rY;`)
      .replace('#include <clipping_planes_fragment>','#include <clipping_planes_fragment>\n'+DITHER)
      .replace('#include <map_fragment>',`
vec3 rNw = normalize(rN);
vec4 rA; vec3 rPt; float rR;
gTri(3.,rP,dFdx(rP),dFdy(rP),rNw,1./2.2,rA,rPt,rR);
vec3 rC = rA.rgb;
rC = mix(rC,rC*vec3(1.02,1.,.95)*1.1,smoothstep(.55,.95,rNw.y)*.35);
rC *= mix(.42,1.,smoothstep(-.3,.15,rY))*mix(.6,1.,smoothstep(0.,.6,rA.a));
diffuseColor.rgb *= rC;`)
      .replace('#include <roughnessmap_fragment>','float roughnessFactor = rR;')
      .replace('#include <normal_fragment_begin>',`#include <normal_fragment_begin>
normal = normalize((viewMatrix*vec4(normalize(rNw-rPt*1.1),0.)).xyz);`)
      .replace('#include <lights_fragment_end>','#include <lights_fragment_end>\nreflectedLight.indirectSpecular *= .5;')
  }
  mat.customProgramCacheKey = () => 'velo-rock'
  return mat
}

// ---------- cover ----------

// distance bands per mesh: [lo,hi] partition range (with margin), fade-out [start,end,+size*k,shrink]
const BANDS = {
  grass:{hi:44,out:[27,40,0,.7]},
  sage:{hi:50,out:[34,44,2,.4]},
  litter:{hi:30,out:[16,26,0,0]},
  rockNear:{hi:31,out:[22,28,0,0]},
  rockFar:{lo:19,hi:80,out:[38,44,5,0],in:[22,28]},
  pebble:{hi:26,out:[14,22,0,0]}
}

export function cover(season) {
  const G = ground(), atlas = paintAtlas(), time = {value:0}
  const group = new T.Group()
  group.name = 'groundcover'
  const rockNearGeo = rockGeo(5), rockFarGeo = rockGeo(1)
  const geos = [rockNearGeo,rockFarGeo]
  const mk = (name,geometry,material,o={}) => {
    if (!geos.includes(geometry)) geos.push(geometry)
    const b = BANDS[name]
    return {name,geometry,material,lo:b.lo||0,hi:b.hi,cell:!!o.cell,shadow:!!o.shadow,depth:o.depth,mesh:null,bit:o.bit||1}
  }
  const cards = (name,geo,o) => mk(name,geo,cardMaterial(atlas,time,BANDS[name].out,season),{cell:true,...o})
  const sageDepth = cardMaterial(atlas,time,BANDS.sage.out,season,true)
  const kinds = {
    grass:{lods:[cards('grass',tuftGeo())]},
    sage:{lods:[cards('sage',sageGeo(),{shadow:true,depth:sageDepth})]},
    litter:{lods:[cards('litter',flatGeo())]},
    rock:{lods:[mk('rockNear',rockNearGeo,rockMaterial(G,BANDS.rockNear.out),{shadow:true}),
      mk('rockFar',rockFarGeo,rockMaterial(G,BANDS.rockFar.out,BANDS.rockFar.in))]},
    pebble:{lods:[mk('pebble',rockFarGeo,rockMaterial(G,BANDS.pebble.out))]}
  }
  kinds.litter.lods[0].material.polygonOffset = true
  kinds.litter.lods[0].material.polygonOffsetFactor = -2
  kinds.litter.lods[0].material.polygonOffsetUnits = -2
  const list = Object.values(kinds)
  for (const k of list) Object.assign(k,{cap:0,n:0,M:new Float32Array(0),C:new Float32Array(0),A:new Float32Array(0)})

  let pending = null, seen = false, building = false
  const cam = new T.Vector3(), last = new T.Vector3(), inv = new T.Matrix4()
  const sync = renderer => {
    if (!pending || pending.frame === renderer.info.render.frame) return
    let i = 0
    for (const k of list) for (const l of k.lods) l.mesh.count = pending.counts[i++]
    pending = null
  }
  const ensure = (k,n) => {
    if (n <= k.M.length/16) return
    const cap = Math.max(1024,2**Math.ceil(Math.log2(n)))
    const grow = (a,s) => { const b = new Float32Array(cap*s); b.set(a); return b }
    k.M = grow(k.M,16); k.C = grow(k.C,3); k.A = grow(k.A,2)
  }
  const meshes = k => {
    const cap = k.M.length/16
    if (cap <= k.cap) return
    k.cap = cap
    for (const l of k.lods) {
      if (l.mesh) { group.remove(l.mesh); l.mesh.dispose() }
      if (l.cell) {
        // Release the uploaded atlas-cell buffer before replacing its attribute.
        l.geometry.dispose()
        l.geometry.setAttribute('aCell',new T.InstancedBufferAttribute(new Float32Array(cap*2),2).setUsage(T.DynamicDrawUsage))
      }
      const mesh = l.mesh = new T.InstancedMesh(l.geometry,l.material,cap)
      mesh.name = l.name
      mesh.instanceMatrix.setUsage(T.DynamicDrawUsage)
      mesh.instanceColor = new T.InstancedBufferAttribute(new Float32Array(cap*3),3).setUsage(T.DynamicDrawUsage)
      mesh.count = 0
      mesh.frustumCulled = false
      mesh.castShadow = l.shadow
      mesh.receiveShadow = true
      if (l.depth) mesh.customDepthMaterial = l.depth
      mesh.onBeforeRender = mesh.onBeforeShadow = sync
      group.add(mesh)
    }
  }
  const partition = frame => {
    const counts = []
    for (const k of list) for (const l of k.lods) {
      const mesh = l.mesh, am = mesh.instanceMatrix.array, ac = mesh.instanceColor.array
      const aa = l.cell ? l.geometry.attributes.aCell.array : null, lo2 = l.lo*l.lo, hi2 = l.hi*l.hi
      const {M,C,A} = k
      let n = 0
      for (let i = 0; i < k.n; i++) {
        const dx = M[i*16+12]-cam.x, dy = M[i*16+13]-cam.y, dz = M[i*16+14]-cam.z, d2 = dx*dx+dy*dy+dz*dz
        if (d2 < lo2 || d2 > hi2) continue
        for (let j = 0; j < 16; j++) am[n*16+j] = M[i*16+j]
        ac[n*3] = C[i*3]; ac[n*3+1] = C[i*3+1]; ac[n*3+2] = C[i*3+2]
        if (aa) { aa[n*2] = A[i*2]; aa[n*2+1] = A[i*2+1] }
        n++
      }
      if (n) {
        const attrs = [[mesh.instanceMatrix,16],[mesh.instanceColor,3]]
        if (aa) attrs.push([l.geometry.attributes.aCell,2])
        for (const [attr,size] of attrs) {
          attr.clearUpdateRanges()
          attr.addUpdateRange(0,n*size)
          attr.needsUpdate = true
        }
      }
      counts.push(n)
    }
    pending = {frame,counts}
  }
  const hook = new T.Mesh(new T.BufferGeometry(),new T.MeshBasicMaterial({colorWrite:false,depthWrite:false,depthTest:false}))
  hook.geometry.setAttribute('position',new T.Float32BufferAttribute(new Float32Array(9),3))
  hook.geometry.setDrawRange(0,0)
  hook.frustumCulled = false
  hook.renderOrder = -1e9
  hook.onBeforeRender = (renderer,scene,camera) => {
    sync(renderer)
    time.value = performance.now()/1000
    cam.setFromMatrixPosition(camera.matrixWorld).applyMatrix4(inv.copy(group.matrixWorld).invert())
    if (!building && (!seen || cam.distanceToSquared(last) > 6)) {
      seen = true
      last.copy(cam)
      partition(renderer.info.render.frame)
    }
  }
  group.add(hook)
  for (const k of list) { ensure(k,1); meshes(k) }

  // instance writer: columns X,Y,Z (already scaled) + position, tint, atlas cell
  const put = (k,x,y,z,ax,ay,az,bx,by,bz,cx,cy,cz,r,g,b,cell) => {
    if (k.n >= k.M.length/16) ensure(k,k.n+1)
    const i = k.n++, M = k.M, o = i*16
    M[o] = ax; M[o+1] = ay; M[o+2] = az; M[o+3] = 0
    M[o+4] = bx; M[o+5] = by; M[o+6] = bz; M[o+7] = 0
    M[o+8] = cx; M[o+9] = cy; M[o+10] = cz; M[o+11] = 0
    M[o+12] = x; M[o+13] = y; M[o+14] = z; M[o+15] = 1
    k.C[i*3] = r; k.C[i*3+1] = g; k.C[i*3+2] = b
    if (cell !== undefined) { k.A[i*2] = (cell&3)*.25; k.A[i*2+1] = (cell>>2)*.25 }
  }
  // upright plant with random yaw
  const plant = (k,x,y,z,w,h,yaw,r,g,b,cell) => {
    const c = Math.cos(yaw), s = Math.sin(yaw)
    put(k,x,y,z,c*w,0,-s*w,0,h,0,s*w,0,c*w,r,g,b,cell)
  }
  // aligned to a (partially) ground-following up vector
  const aligned = (k,x,y,z,ux,uy,uz,yaw,sx,sy,sz,lift,r,g,b,cell) => {
    const l = Math.sqrt(ux*ux+uy*uy+uz*uz)
    ux /= l; uy /= l; uz /= l
    let tx = Math.cos(yaw), tz = Math.sin(yaw)
    const d = tx*ux+tz*uz
    let txx = tx-ux*d, ty = -uy*d, tzz = tz-uz*d
    const tl = Math.sqrt(txx*txx+ty*ty+tzz*tzz)
    txx /= tl; ty /= tl; tzz /= tl
    // Z = X × Y
    const zx = ty*uz-tzz*uy, zy = tzz*ux-txx*uz, zz = txx*uy-ty*ux
    put(k,x+ux*lift,y+uy*lift,z+uz*lift,txx*sx,ty*sx,tzz*sx,ux*sy,uy*sy,uz*sy,zx*sz,zy*sz,zz*sz,r,g,b,cell)
  }

  return {
    group,
    *build(spots) {
      // Keep the displayed instances intact if preparation is interrupted.
      const previous = list.map(k => ({n:k.n,M:k.M,C:k.C,A:k.A}))
      let committed = false
      building = true
      try {
        for (const k of list) {
          k.n = 0
          k.M = new Float32Array(k.M.length)
          k.C = new Float32Array(k.C.length)
          k.A = new Float32Array(k.A.length)
        }
        const {grass,sage,litter,rock,pebble} = kinds
        let sx = 0, sy = 0, sz = 0
        for (let si = 0; si < spots.length; si++) {
          if (si%64===0) yield
          const p = spots[si], x = p.x, z = p.z
          sx += x; sy += p.y; sz += z
          const road = p.road||0
          if (road > .5) continue
          reseed(p.seed|0)
          const ny = Math.max(.2,p.ny), steep = 1-ny, can = p.canopy||0, y0 = p.y, gx = -p.nx/ny, gz = -p.nz/ny
          zones(x,z,steep,can,road)
          const open = (1-Z.rock)*(1-Z.sh)*(1-Z.need*.85)
          const edge = 1-.5*smooth(.05,.45,road)
          let nG = Math.floor(open*(1-Z.dirt*.7)*3.4+R())
          // sagebrush: clustered, open dry ground, not on cuts
          if (steep < .4 && can < .3 && road < .2) {
            const s0 = vn(x/25+60,z/25+20)
            if (s0 > .357) {
              const sz0 = s0*.7+vn(x/6,z/6)*.3
              if (sz0 > .55 && R() < (sz0-.55)*2.4*open*(1-Z.green*.6)) {
                const dx = R()-.5, dz = R()-.5, s = .55+R()*.75, b = .85+R()*.3
                plant(sage,x+dx,y0+gx*dx+gz*dz-.06*s,z+dz,s*(1+R()*.3),s*(.75+R()*.3),R()*TAU,b*.98,b,b*(.96+R()*.08),R() < .3+.4*smooth(.02,.15,road) ? CELL.sageBloom : CELL.sage)
                nG = Math.min(nG,1)
              }
            }
          }
          const hk = edge*(1-.25*can)
          for (let i = 0; i < nG; i++) {
            const dx = R()-.5, dz = R()-.5, green = R() < Z.green, q = R()
            const cell = green ? (q < .65 ? CELL.green : CELL.mixed) : (q < .45 ? CELL.dry : q < .75 ? CELL.dryHeads : CELL.mixed)
            const u = R(), hue = fr(u*7.31)-.5, h = (green ? .32+u*.3 : .4+u*.45)*hk, w = h*(1+hue*.4+.2), b = .82+fr(u*3.7)*.32
            plant(grass,x+dx,y0+gx*dx+gz*dz-.03,z+dz,w,h,fr(q*13.7)*TAU,b*(1+.06*hue),b,b*(1-.12*hue),cell)
          }
          if ((Z.rock > .3 || Z.dirt > .5) && R() < .3) {
            const dx = R()-.5, dz = R()-.5, u = R(), h = .2+u*.2, b = .85+fr(u*5.3)*.3
            plant(grass,x+dx,y0+gx*dx+gz*dz-.02,z+dz,h*1.3,h,fr(u*11.3)*TAU,b,b,b,CELL.sprig)
          }
          // wildflowers in small clusters
          let flower = -1
          const fq = R()
          if (Z.green > .4 && fq < .18 && vn(x*.15+40,z*.15+11) > .62) flower = fq < .135 ? CELL.lupine : CELL.aster
          else if (Z.green < .5 && fq > .93 && vn(x*.2+3,z*.2+5) > .72) flower = CELL.paintbrush
          if (flower >= 0 && open > .5 && road < .3) {
            const dx = R()-.5, dz = R()-.5, u = R(), h = .35+u*.3, b = .9+fr(u*7.7)*.2
            plant(grass,x+dx,y0+gx*dx+gz*dz-.02,z+dz,h*.9,h,fr(u*17.1)*TAU,b,b,b,flower)
          }
          // rocks: power-law sizes, many more on cuts/steep ground
          const bz = vn(x/18+90,z/18)
          const pr = .012+Z.rock*.3+smooth(.08,.2,steep)*.08+Z.dirt*.02+Z.sh*.06+(bz > .72 ? .05 : 0)
          if (R() < pr) {
            const dx = R()-.5, dz = R()-.5, big = Z.rock+(bz > .72 ? 1 : 0)
            const s = .12+R()**3*(.5+big*1.1)
            const tan = R(), b = .78+R()*.35
            const k = s < .2 ? pebble : rock, f = .75
            aligned(k,x+dx,y0+gx*dx+gz*dz,z+dz,p.nx*f,p.ny*f+(1-f),p.nz*f,R()*TAU,s*(.8+R()*.5),s*(.7+R()*.7),s*(.8+R()*.5),-.04*s,
              b*(1+.06*tan),b*(1+.01*tan),b*(1-.08*tan))
          }
          if (R() < .12*(Z.dirt+Z.sh+Z.rock)+.01) {
            const n = 1+(R()*3|0)
            for (let i = 0; i < n; i++) {
              const dx = R()-.5, dz = R()-.5, s = .04+R()*.09, u = R(), b = .8+u*.35, tan = fr(u*7.3)
              aligned(pebble,x+dx,y0+gx*dx+gz*dz,z+dz,p.nx,p.ny,p.nz,fr(u*13.1)*TAU,s,s*(.6+tan*.5),s*(.8+fr(u*3.1)*.4),0,b*(1+.06*tan),b,b*(1-.08*tan))
            }
          }
          // litter under canopy, the odd stick in the open
          const nL = Math.floor(Z.need*1.2+R()*.9)+(R() < .006 ? 1 : 0)
          for (let i = 0; i < nL; i++) {
            const dx = R()-.5, dz = R()-.5, u = R(), s = .5+u*.7, q = R(), b = .8+fr(u*5.9)*.3
            const cell = Z.need < .2 ? CELL.sticks : q < .5 ? CELL.needles : q < .72 ? CELL.sticks : q < .88 ? CELL.cones : CELL.leaves
            aligned(litter,x+dx,y0+gx*dx+gz*dz,z+dz,p.nx,p.ny,p.nz,fr(q*17.3)*TAU,s,1,s,.015,b,b,b,cell)
          }
        }
        for (const k of list) meshes(k)
        if (!seen && spots.length) cam.set(sx/spots.length,sy/spots.length,sz/spots.length)
        partition(-1)
        committed = true
      } finally {
        if (!committed) list.forEach((k,i) => Object.assign(k,previous[i]))
        building = false
      }
    },
    dispose() {
      group.removeFromParent()
      for (const k of list) for (const l of k.lods) { l.mesh?.dispose(); l.material.dispose() }
      for (const g of geos) g.dispose()
      sageDepth.dispose()
      hook.geometry.dispose()
      hook.material.dispose()
      atlas.dispose()
      release()
    }
  }
}
