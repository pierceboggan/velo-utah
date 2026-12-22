import * as T from 'three'

// Procedural Wasatch trees: alpha-tested card foliage on branching skeletons, one texture atlas,
// one InstancedMesh per kind and LOD (6 draw calls), dithered cross-fade between LODs.

const S = 2048
const R = {
  spray:[0,0,1024,512], clump:[1024,0,512,512], tip:[1536,0,512,512],
  aspen:[0,512,1024,512], oak:[1024,512,1024,512],
  aspenBark:[0,1024,512,1024], conBark:[512,1024,256,1024], oakBark:[768,1024,256,1024],
  aspenMass:[1024,1024,512,512], oakMass:[1536,1024,512,512], conMass:[1024,1536,1024,512]
}
const TAU = Math.PI*2
const V = (x=0,y=0,z=0) => new T.Vector3(x,y,z)
const UP = V(0,1,0)
const clamp = (x,a=0,b=1) => Math.min(b,Math.max(a,x))
const smooth = (a,b,x) => { const t = clamp((x-a)/(b-a)); return t*t*(3-2*t) }
const rng = s => () => {
  s = s+0x6d2b79f5|0
  let t = Math.imul(s^s>>>15,1|s)
  t = t+Math.imul(t^t>>>7,61|t)^t
  return ((t^t>>>14)>>>0)/4294967296
}
const rgb = (h,k=1,a=1) => {
  const n = parseInt(h.slice(1),16), f = x => Math.min(255,x*k)|0
  return `rgba(${f(n>>16)},${f(n>>8&255)},${f(n&255)},${a})`
}
const pick = (r,list) => list[r()*list.length|0]

// ---------- painting ----------

function wrapped(x0,y0,w,h,x,y,m,fn) {
  for (const ox of [-w,0,w]) for (const oy of [-h,0,h]) {
    const px = x+ox, py = y+oy
    if (px > x0-m && px < x0+w+m && py > y0-m && py < y0+h+m) fn(px,py)
  }
}

function twig(segs,r,x,y,a,len,bend,depth,parts=4) {
  let px = x, py = y
  for (let k = 0; k < parts; k++) {
    a += bend*(.6+r()*.8)
    const nx = px+Math.cos(a)*len/parts, ny = py+Math.sin(a)*len/parts
    segs.push([px,py,nx,ny,(k+1)/parts,depth])
    if (depth > 0 && k < parts-1 && r() < .85) for (const side of [-1,1]) if (r() < .8)
      twig(segs,r,nx,ny,a+side*(.55+r()*.4),len*(.3+r()*.18)*(1-k/parts*.5),-side*.04,depth-1,3)
    px = nx
    py = ny
  }
}

function needleLayers(g,r,segs,len,layers) {
  for (const L of layers) {
    const buckets = L.colors.map(() => [])
    for (const [ax,ay,bx,by,tip,depth] of segs) {
      const dx = bx-ax, dy = by-ay, d = Math.hypot(dx,dy)
      if (d < .5) continue
      const ux = dx/d, uy = dy/d, nl = len*(depth > 1 ? 1.1 : depth > 0 ? 1 : .85)
      for (let s = r()*L.step; s < d; s += L.step) {
        const x = ax+ux*s, y = ay+uy*s
        for (const side of [-1,1]) {
          const a = side*(.45+r()*.85)*(L.spread||1), c = Math.cos(a), sn = Math.sin(a)
          const vx = ux*c-uy*sn, vy = ux*sn+uy*c, l = nl*L.len*(.6+r()*.6)
          if (L.upOnly && vy > .15) continue
          const fresh = tip > .8 && depth < 2 && r() < L.fresh
          const i = fresh ? L.colors.length-1 : Math.min(L.colors.length-2,r()*(L.colors.length-1)*(1-.35*clamp(vy))|0)
          buckets[i].push(x,y,x+vx*l,y+vy*l)
        }
      }
    }
    g.lineWidth = L.width
    g.lineCap = 'round'
    buckets.forEach((b,i) => {
      g.strokeStyle = L.colors[i]
      g.beginPath()
      for (let k = 0; k < b.length; k += 4) { g.moveTo(b[k],b[k+1]); g.lineTo(b[k+2],b[k+3]) }
      g.stroke()
    })
  }
}

function wood(g,segs,color,scale) {
  g.strokeStyle = color
  g.lineCap = 'round'
  for (const [ax,ay,bx,by,tip,depth] of segs) {
    if (depth < 1) continue
    g.lineWidth = scale*depth*(1.4-tip*.6)
    g.beginPath(); g.moveTo(ax,ay); g.lineTo(bx,by); g.stroke()
  }
}

const CONIFER = [
  {step:2.1,len:1.2,width:2.4,fresh:0,colors:['#0f1c17','#13231c','#172a22','#000']},
  {step:1.35,len:1,width:1.8,fresh:.25,colors:['#1d3328','#223b2e','#284434','#23403a','#30503c','#55804c']},
  {step:2.6,len:.85,width:1.5,fresh:.5,upOnly:true,colors:['#38593f','#3f6246','#456a55','#4f7350','#6c9a5a']}
]

function paintConifer(g,r) {
  // spray: a full branch, stem along +x, twigs alternate, widest a third of the way out
  let [x0,y0,w,h] = R.spray
  let segs = []
  const P = s => [x0+10+s*(w-26),y0+h/2+h*.06*(s*s-.5*Math.sin(s*Math.PI))]
  for (let i = 0; i < 30; i++) { const a = P(i/30), b = P((i+1)/30); segs.push([...a,...b,(i+1)/30,3]) }
  for (let i = 0; i < 34; i++) {
    const s = .05+.93*(i+r()*.6)/34, side = i%2 ? 1 : -1, [px,py] = P(s), q = P(s+.01)
    const a = Math.atan2(q[1]-py,q[0]-px)+side*(.6+r()*.35)
    const len = h*(.08+.4*Math.sin(Math.PI*Math.pow(s,.7)))*(.75+r()*.4)
    twig(segs,r,px,py,a,len,-side*.05,1)
  }
  wood(g,segs,'#3b2c21',1.6)
  needleLayers(g,r,segs,15,CONIFER)
  // dense needle clump used to fill the crown core
  ;[x0,y0,w,h] = R.clump
  segs = []
  for (let i = 0; i < 34; i++) {
    const a = r()*TAU, d = r()*40
    twig(segs,r,x0+w/2+Math.cos(a)*d,y0+h/2+Math.sin(a)*d,a,(.55+r()*.4)*w*.42,(r()-.5)*.1,1)
  }
  wood(g,segs,'#3b2c21',1.3)
  needleLayers(g,r,segs,15,CONIFER)
  // spire top: vertical leader with short upswept twigs
  ;[x0,y0,w,h] = R.tip
  segs = []
  for (let i = 0; i < 20; i++) segs.push([x0+w/2,y0+h-10-i*(h-20)/20,x0+w/2,y0+h-10-(i+1)*(h-20)/20,(i+1)/20,2])
  for (let i = 0; i < 30; i++) {
    const s = i/30, side = i%2 ? 1 : -1, y = y0+h-14-s*(h-40)
    const len = (w*.46*(1-s)+16)*(.75+r()*.4)
    twig(segs,r,x0+w/2,y,-Math.PI/2+side*(1.05-s*.4+r()*.2),len,side*.05,1,3)
  }
  wood(g,segs,'#3b2c21',1.3)
  needleLayers(g,r,segs,14,CONIFER)
  // far-LOD layer: a wide skirt of several overlapping branches
  ;[x0,y0,w,h] = R.conMass
  segs = []
  for (let i = 0; i < 40; i++) {
    const x = x0+w/2+(r()-.5)*w*.75, y = y0+h*.35+r()*h*.35, side = x < x0+w/2 ? -1 : 1
    twig(segs,r,x,y,side > 0 ? .1+r()*.3 : Math.PI-.1-r()*.3,(.25+r()*.25)*w*.5,side*.04,1)
  }
  wood(g,segs,'#3b2c21',1.3)
  needleLayers(g,r,segs,16,CONIFER)
}

function leafPath(g,shape,L,W,r) {
  g.beginPath()
  g.moveTo(0,0)
  if (shape === 'aspen') {
    g.bezierCurveTo(-L*.06,-W*1.15,L*.62,-W*1.2,L,0)
    g.bezierCurveTo(L*.62,W*1.2,-L*.06,W*1.15,0,0)
    return
  }
  const n = 14, lobes = 3+(r()*2|0), pts = []
  for (let i = 0; i <= n; i++) {
    const t = i/n, lobe = .5+.5*Math.abs(Math.cos(t*Math.PI*(lobes+.5)))
    pts.push([L*t,W*Math.pow(Math.sin(Math.PI*Math.pow(t,.85)),.8)*(t > .85 ? 1 : lobe)])
  }
  for (const [x,y] of pts) g.lineTo(x,-y)
  for (let i = pts.length-1; i >= 0; i--) g.lineTo(pts[i][0],pts[i][1]*(.9+r()*.2))
  g.closePath()
}

function leafCluster(g,r,[x0,y0,w,h],o) {
  g.save()
  g.beginPath(); g.rect(x0,y0,w,h); g.clip()
  const cx = x0+w/2, cy = y0+h/2, rx = w/2-o.L*1.3, ry = h/2-o.L*1.3
  const centers = []
  for (let i = 0; i < o.clusters; i++) {
    const a = r()*TAU, d = Math.pow(r(),o.spread)
    centers.push([cx+Math.cos(a)*d*rx,cy+Math.sin(a)*d*ry])
  }
  g.strokeStyle = o.twig
  g.lineCap = 'round'
  for (const [x,y] of centers) {
    g.lineWidth = 1.5+r()*1.5
    g.beginPath()
    g.moveTo(cx+(x-cx)*.25,y0+h-4)
    g.quadraticCurveTo(cx+(x-cx)*.7,cy+(y-cy)*.4+h*.15,x,y)
    g.stroke()
  }
  const leaves = []
  for (const [x,y] of centers) for (let k = 0; k < o.per; k++) {
    const a = r()*TAU, d = o.L*(.1+r()*.7)
    leaves.push({x:x+Math.cos(a)*d*.6,y:y+Math.sin(a)*d*.6,a:a+(r()-.5)*.8,z:r(),s:.7+r()*.6,f:.3+r()*.7})
  }
  leaves.sort((a,b) => a.z-b.z)
  for (const l of leaves) {
    const lit = clamp(.55+.5*l.z+.25*(1-(l.y-y0)/h)-.15*Math.hypot((l.x-cx)/w,(l.y-cy)/h))
    const under = r() < o.under
    const base = under ? pick(r,o.pale) : pick(r,o.colors)
    const L = o.L*l.s, W = L*o.width*l.f
    g.save()
    g.translate(l.x,l.y)
    g.rotate(l.a)
    g.strokeStyle = rgb(o.twig.slice(0,7),1.2)
    g.lineWidth = 1
    g.beginPath(); g.moveTo(-L*o.stalk,0); g.lineTo(0,0); g.stroke()
    leafPath(g,o.shape,L,W,r)
    const k = (under ? .95 : .7+.5*lit)*(.92+r()*.16)
    const grad = g.createLinearGradient(0,-W,0,W)
    grad.addColorStop(0,rgb(base,k*1.12))
    grad.addColorStop(.5,rgb(base,k))
    grad.addColorStop(1,rgb(base,k*.78))
    g.fillStyle = grad
    g.fill()
    g.strokeStyle = rgb(base,k*.6,.5)
    g.lineWidth = .8
    g.stroke()
    if (L > 14) {
      g.strokeStyle = rgb(base,k*1.3,.55)
      g.beginPath(); g.moveTo(0,0); g.lineTo(L*.85,0); g.stroke()
    }
    if (!under && r() < o.shine) {
      g.fillStyle = 'rgba(255,255,240,.18)'
      g.beginPath(); g.ellipse(L*.45,-W*.3,L*.25,W*.25,0,0,TAU); g.fill()
    }
    g.restore()
  }
  g.restore()
}

const ASPEN = {shape:'aspen',width:.42,stalk:.7,twig:'#6b6452',under:.16,shine:.3,
  colors:['#5d8a35','#6a983c','#527d2f','#759f45','#47722b','#6b9236'],pale:['#a3b787','#b2c495','#93a877']}
const OAK = {shape:'oak',width:.3,stalk:.15,twig:'#4f4538',under:.1,shine:.25,
  colors:['#4a6b2b','#3e5d25','#567630','#5f7e36','#36521f','#64792f'],pale:['#7e9064','#8a9a6e']}

function paintBark(g,r) {
  // quaking aspen: chalky green-white with lenticels and black eye-shaped branch scars
  let [x0,y0,w,h] = R.aspenBark
  g.save(); g.beginPath(); g.rect(x0,y0,w,h); g.clip()
  g.fillStyle = '#cdd0bf'; g.fillRect(x0,y0,w,h)
  for (let i = 0; i < 700; i++) {
    const x = x0+r()*w, y = y0+r()*h, rad = 6+r()*40, c = pick(r,['#b9bda7','#dcdecf','#aeb39c','#c4c9b0','#d6d3c2','#b7b8a6'])
    wrapped(x0,y0,w,h,x,y,rad,(px,py) => {
      const gr = g.createRadialGradient(px,py,0,px,py,rad)
      gr.addColorStop(0,rgb(c,1,.35)); gr.addColorStop(1,rgb(c,1,0))
      g.fillStyle = gr; g.fillRect(px-rad,py-rad,rad*2,rad*2)
    })
  }
  for (let i = 0; i < 900; i++) {
    const x = x0+r()*w, y = y0+r()*h, lw = 3+r()*13, lh = .8+r()*1.6
    wrapped(x0,y0,w,h,x,y,20,(px,py) => {
      g.fillStyle = rgb(pick(r,['#57554b','#6b685c','#47463e']),1,.25+r()*.45)
      g.beginPath(); g.ellipse(px,py,lw,lh,0,0,TAU); g.fill()
    })
  }
  for (let i = 0; i < 16; i++) {
    const x = x0+r()*w, y = y0+r()*h, sw = 14+r()*30, sh = 5+r()*11, big = r() < .5
    wrapped(x0,y0,w,h,x,y,90,(px,py) => {
      g.fillStyle = 'rgba(40,38,33,.35)'
      g.beginPath(); g.ellipse(px,py,sw*1.5,sh*1.8,0,0,TAU); g.fill()
      g.fillStyle = '#1d1b18'
      g.beginPath()
      g.moveTo(px-sw,py)
      g.quadraticCurveTo(px,py-sh*1.6,px+sw,py)
      g.quadraticCurveTo(px,py+sh*1.6,px-sw,py)
      g.fill()
      if (big) {
        g.strokeStyle = '#25231f'; g.lineWidth = 3+r()*3; g.lineCap = 'round'
        g.beginPath(); g.moveTo(px-sw*2.2,py+sh*2.4); g.quadraticCurveTo(px,py-sh*.5,px+sw*2.2,py+sh*2.4); g.stroke()
      }
    })
  }
  for (let i = 0; i < 40; i++) {
    const x = x0+r()*w, y = y0+r()*h, l = 10+r()*40
    wrapped(x0,y0,w,h,x,y,60,(px,py) => {
      g.strokeStyle = rgb('#2a2824',1,.5+r()*.4); g.lineWidth = 1+r()*2.5
      g.beginPath(); g.moveTo(px,py); g.lineTo(px+(r()-.5)*6,py+l); g.stroke()
    })
  }
  g.restore()
  // conifer: grey-brown scaly plates
  ;[x0,y0,w,h] = R.conBark
  g.save(); g.beginPath(); g.rect(x0,y0,w,h); g.clip()
  g.fillStyle = '#3e322a'; g.fillRect(x0,y0,w,h)
  for (let i = 0; i < 900; i++) {
    const x = x0+r()*w, y = y0+r()*h, pw = 6+r()*16, ph = 10+r()*30
    wrapped(x0,y0,w,h,x,y,40,(px,py) => {
      g.fillStyle = rgb(pick(r,['#6a5646','#5a4a3d','#776453','#4d3f34','#7f7266','#625750']),.95+r()*.2)
      g.beginPath(); g.ellipse(px,py,pw/2,ph/2,(r()-.5)*.4,0,TAU); g.fill()
    })
  }
  g.restore()
  // gambel oak: grey furrowed
  ;[x0,y0,w,h] = R.oakBark
  g.save(); g.beginPath(); g.rect(x0,y0,w,h); g.clip()
  g.fillStyle = '#6d675c'; g.fillRect(x0,y0,w,h)
  for (let i = 0; i < 260; i++) {
    const x = x0+r()*w, y = y0+r()*h, l = 30+r()*120
    wrapped(x0,y0,w,h,x,y,160,(px,py) => {
      g.strokeStyle = rgb(pick(r,['#4a453e','#3f3b35','#857f72','#958f82']),1,.8); g.lineWidth = 1+r()*4
      g.beginPath(); g.moveTo(px,py); g.lineTo(px+(r()-.5)*8,py+l); g.stroke()
    })
  }
  g.restore()
}

// Coverage-preserving mip chain so alpha-tested foliage doesn't thin out with distance.
function mipChain(data) {
  const levels = [{data,width:S,height:S}]
  const cover = d => { let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i] > 127) n++; return n }
  const target = cover(data)/(S*S)
  let src = data, s = S
  while (s > 1) {
    const h = s>>1, dst = new Uint8Array(h*h*4), hist = new Uint32Array(256)
    for (let y = 0; y < h; y++) for (let x = 0; x < h; x++) {
      const o = (y*h+x)*4
      let a = 0, wr = 0, wg = 0, wb = 0, wt = 0
      for (const [dx,dy] of [[0,0],[1,0],[0,1],[1,1]]) {
        const i = ((y*2+dy)*s+x*2+dx)*4, wgt = src[i+3]+2
        a += src[i+3]; wr += src[i]*wgt; wg += src[i+1]*wgt; wb += src[i+2]*wgt; wt += wgt
      }
      dst[o] = wr/wt; dst[o+1] = wg/wt; dst[o+2] = wb/wt; dst[o+3] = a/4
      hist[a>>2]++
    }
    let need = target*h*h, t = 255
    while (t > 1 && need > 0) need -= hist[t--]
    const k = clamp(127.5/Math.max(t,1),1,3)
    if (k > 1) for (let i = 3; i < dst.length; i += 4) dst[i] = Math.min(255,dst[i]*k)
    levels.push({data:dst,width:h,height:h})
    src = dst
    s = h
  }
  return levels
}

function paintAtlas() {
  const r = rng(1729)
  const A = document.createElement('canvas')
  A.width = A.height = S
  const g = A.getContext('2d',{willReadFrequently:true})
  paintConifer(g,r)
  leafCluster(g,r,R.aspen,{...ASPEN,L:44,clusters:30,per:12,spread:.7})
  leafCluster(g,r,R.oak,{...OAK,L:58,clusters:30,per:10,spread:.6})
  leafCluster(g,r,R.aspenMass,{...ASPEN,L:24,clusters:70,per:14,spread:.6,under:.1})
  leafCluster(g,r,R.oakMass,{...OAK,L:26,clusters:70,per:13,spread:.55})
  paintBark(g,r)
  // Bleed colors under transparent texels so filtered edges don't fringe dark.
  const B = document.createElement('canvas')
  B.width = B.height = S
  const b = B.getContext('2d',{willReadFrequently:true})
  b.fillStyle = '#2c4128'
  b.fillRect(0,0,S,S)
  for (const f of ['blur(16px)','blur(6px)','blur(2px)']) { b.filter = f; b.drawImage(A,0,0); b.drawImage(A,0,0) }
  b.filter = 'none'
  b.drawImage(A,0,0)
  const color = b.getImageData(0,0,S,S).data, alpha = g.getImageData(0,0,S,S).data
  const data = new Uint8Array(S*S*4)
  for (let i = 0; i < data.length; i += 4) {
    data[i] = color[i]; data[i+1] = color[i+1]; data[i+2] = color[i+2]; data[i+3] = alpha[i+3]
  }
  const tex = new T.DataTexture(data,S,S,T.RGBAFormat)
  tex.mipmaps = mipChain(data)
  tex.generateMipmaps = false
  tex.minFilter = T.LinearMipmapLinearFilter
  tex.magFilter = T.LinearFilter
  tex.colorSpace = T.SRGBColorSpace
  tex.anisotropy = 4
  tex.needsUpdate = true
  return tex
}

// ---------- geometry ----------

const uvr = (k,s,t) => { const [x,y,w,h] = R[k]; return [(x+2+s*(w-4))/S,(y+2+t*(h-4))/S] }

function builder() {
  const p = [], n = [], u = [], c = [], a = [], ix = []
  return {
    get count() { return p.length/3 },
    vert(v,nn,uv,ao,aux,leafSeed=0) { p.push(v.x,v.y,v.z); n.push(nn.x,nn.y,nn.z); u.push(...uv); c.push(ao,ao,ao); a.push(...aux,leafSeed) },
    tri(i,j,k) { ix.push(i,j,k) },
    build() {
      const g = new T.BufferGeometry()
      g.setAttribute('position',new T.Float32BufferAttribute(p,3))
      g.setAttribute('normal',new T.Float32BufferAttribute(n,3))
      g.setAttribute('uv',new T.Float32BufferAttribute(u,2))
      g.setAttribute('color',new T.Float32BufferAttribute(c,3))
      g.setAttribute('aux',new T.Float32BufferAttribute(a,4))
      g.setIndex(ix)
      g.computeBoundingSphere()
      return g
    }
  }
}

function card(m,o,du,dv,len,wid,key,segs,bend,shade) {
  const b = m.count
  const leafSeed = rng(b+1)()
  for (let i = 0; i <= segs; i++) for (let j = 0; j < 2; j++) {
    const s = i/segs, v = o.clone().addScaledVector(du,len*s).addScaledVector(dv,wid*(j-.5))
    if (bend) v.add(bend(s))
    const [nn,ao,aux] = shade(v)
    m.vert(v,nn,uvr(key,s,j),ao,aux,leafSeed)
  }
  for (let i = 0; i < segs; i++) { const k = b+i*2; m.tri(k,k+1,k+3); m.tri(k,k+3,k+2) }
}

function tube(m,pts,rad,sides,key,shade) {
  for (let i = 0; i < pts.length-1; i++) {
    const a0 = pts[i], a1 = pts[i+1], ax = a1.clone().sub(a0).normalize()
    const e1 = (Math.abs(ax.y) > .9 ? V(0,0,1) : V(0,1,0)).cross(ax).normalize(), e2 = ax.clone().cross(e1)
    const b = m.count, span = Math.min(1,a0.distanceTo(a1)/(pts.seg||a0.distanceTo(a1)))
    for (let k = 0; k < 2; k++) for (let j = 0; j <= sides; j++) {
      const ang = j/sides*TAU, d = e1.clone().multiplyScalar(Math.cos(ang)).addScaledVector(e2,Math.sin(ang))
      const v = (k ? a1 : a0).clone().addScaledVector(d,k ? rad[i+1] : rad[i])
      const [ao,aux] = shade(v)
      m.vert(v,d,uvr(key,j/sides,k ? 1-span : 1),ao,aux)
    }
    for (let j = 0; j < sides; j++) { const r0 = b+j, r1 = b+sides+1+j; m.tri(r0,r0+1,r1+1); m.tri(r0,r1+1,r1) }
  }
}

// Card basis facing roughly along n, texture-up kept near world-up.
function basis(n,r,twist=.45) {
  const du = UP.clone().cross(n)
  if (du.lengthSq() < 1e-4) du.set(1,0,0)
  du.normalize()
  const dv = n.clone().cross(du).normalize().negate()
  const a = (r()-.5)*twist*2, c = Math.cos(a), s = Math.sin(a)
  return [du.clone().multiplyScalar(c).addScaledVector(dv,s),dv.clone().multiplyScalar(c).addScaledVector(du,-s)]
}

const randDir = r => { const z = r()*2-1, a = r()*TAU, s = Math.sqrt(1-z*z); return V(Math.cos(a)*s,z,Math.sin(a)*s) }

function conifer(far) {
  const m = builder(), r = rng(far ? 11 : 5), H = 20, Rc = 3.4, base = H*.06, top = H
  const radAt = t => Rc*Math.pow(clamp(1-t),.92)*(t < .12 ? .78+t*1.85 : 1)
  const shade = jit => v => {
    const t = clamp((v.y-base)/(top-base)), rad = Math.max(radAt(t),.45), d = Math.hypot(v.x,v.z), e = clamp(d/rad,0,1.3)
    const n = V(v.x/rad,.42+.5*smooth(.75,1,t),v.z/rad).add(jit||V()).normalize()
    const ao = (.28+.72*Math.pow(clamp(e),.9))*(.72+.28*Math.pow(t,.5))
    return [n,ao,[1,.11*Math.pow(v.y/H,2)+.025*e*(v.y/H),0]]
  }
  const pts = [], rad = []
  const trunkTop = far ? H*.25 : H*.97
  for (let y = 0; y <= trunkTop+.01; y += far ? trunkTop : 4) { pts.push(V(0,y,0)); rad.push(.3*(1-.95*y/H)+.12*Math.exp(-y*2)) }
  pts.seg = 5
  tube(m,pts,rad,far ? 3 : 7,'conBark',v => [.5-.25*smooth(2,5,v.y),[0,.11*Math.pow(v.y/H,2),0]])
  if (far) for (let j = 0; j < 3; j++) {
    const az = j*Math.PI/3+.2, du = V(Math.cos(az),0,Math.sin(az)), tw = Rc*2.15
    card(m,V(0,(base*.5+H*1.01)/2,0).addScaledVector(du,-tw/2),du,V(0,-1,0),tw,H*1.01-base*.5,'tip',1,null,shade())
  }
  const levels = far ? 7 : 34
  for (let k = 0; k < levels; k++) {
    const t = (k+.3+r()*.5)/levels*.94, y = base+t*(top-base), rr = radAt(t)
    const n = far ? 4 : Math.max(3,Math.round(6-t*2))
    for (let j = 0; j < n; j++) {
      const az = k*2.4+j*TAU/n+(r()-.5)*.8, droop = -(.12+.42*(1-t))*(.6+r()*.7)
      const du = V(Math.cos(az)*Math.cos(droop),Math.sin(droop),Math.sin(az)*Math.cos(droop))
      const dv0 = V(-Math.sin(az),0,Math.cos(az)), roll = (r() < .5 ? -1 : 1)*(.2+r()*(far ? .7 : 1.1))
      const dv = dv0.applyAxisAngle(du,roll)
      const len = rr*(.85+r()*.35)+.3, wid = len*(far ? .7 : .5)*(.85+r()*.3)
      const lift = len*(.08+.14*r()), origin = V(Math.cos(az)*.08,y,Math.sin(az)*.08)
      const jit = randDir(r).multiplyScalar(.18)
      card(m,origin,du,dv,len,wid,far ? 'conMass' : 'spray',far ? 1 : 2,
        s => V(0,lift*s*s*2-lift*s*.4,0),shade(jit))
      if (!far) {
        const cross = dv.clone().applyAxisAngle(du,Math.PI/2)
        const start = origin.clone().addScaledVector(du,len*.12)
        card(m,start,du,cross,len*.8,wid*.85,'spray',1,
          s => V(0,lift*(.1+s*s),0),shade(jit))
        if (k%2===0) {
          const end = origin.clone().addScaledVector(du,len*.82).add(V(0,lift*.8,0))
          tube(m,[origin,end],[.035*(1-t)+.008,.006],3,'conBark',
            v => [.45,[0,.11*Math.pow(v.y/H,2),0]])
        }
      }
    }
  }
  // crown core fill so you can't see sky straight through the tree
  const fills = far ? 0 : 8
  for (let k = 0; k < fills; k++) {
    const t = (k+.5)/fills*.8, y = base+t*(top-base), rr = radAt(t)*1.5+.6, az = r()*Math.PI
    for (const off of [0,Math.PI/2]) {
      const du = V(Math.cos(az+off),0,Math.sin(az+off))
      card(m,V(0,y,0).addScaledVector(du,-rr/2),du,V(0,-1,0),rr,Math.min(rr,(top-base)/fills*1.6),'clump',1,null,shade())
    }
  }
  // spire top
  const ty = H*.8, tw = radAt(.78)*2.6+.6
  if (!far) for (let j = 0; j < 3; j++) {
    const az = j*Math.PI/3+.3, du = V(Math.cos(az),0,Math.sin(az))
    card(m,V(0,(ty+H*1.01)/2,0).addScaledVector(du,-tw/2),du,V(0,-1,0),tw,H*1.01-ty,'tip',1,null,shade())
  }
  return m.build()
}

function crown(m,r,n,c,a,b,size,key,flutter,bias=0,jit=.3) {
  for (let i = 0; i < n; i++) {
    const d = randDir(r)
    d.y = d.y*(1-bias)+bias*Math.abs(d.y)
    const f = .5+.5*Math.sqrt(r())
    const p = V(c.x+d.x*a*f,c.y+d.y*b*f,c.z+d.z*a*f)
    const [du,dv] = basis(d.clone().add(randDir(r).multiplyScalar(.9)).normalize(),r)
    const s = size*(.8+r()*.4), w = key.endsWith('Mass') ? s : s*2, j = randDir(r).multiplyScalar(jit)
    card(m,p.clone().addScaledVector(du,-w/2),du,dv,w,s,key,1,null,v => {
      const q = V((v.x-c.x)/a,(v.y-c.y)/b,(v.z-c.z)/a), e = q.length()
      const nn = V(q.x/a,q.y/b+.15,q.z/a).normalize().add(j).normalize()
      const ao = (.3+.7*smooth(.15,1.05,e))*(.72+.28*clamp(q.y*.5+.5))
      return [nn,ao,[1,.15*Math.pow(clamp(v.y/(c.y+b)),2),flutter]]
    })
  }
}

function aspen(far) {
  const m = builder(), r = rng(far ? 23 : 17), H = 14, Rc = 2.3
  const c = V(0,H*.67,0), a = Rc, b = H*.3
  const bend = y => V(.12*Math.sin(y*.33+1),0,.08*Math.sin(y*.27))
  const pts = [], rad = []
  const step = far ? H*.31 : 1.75
  for (let y = 0; y <= H*.93+.01; y += step) { pts.push(V(0,y,0).add(bend(y))); rad.push(.15*(1-.82*y/H)+.06*Math.exp(-y*3)) }
  pts.seg = 1.75
  const sway = v => [0,.15*Math.pow(clamp(v.y/H),2),0]
  tube(m,pts,rad,far ? 4 : 9,'aspenBark',v => [(.62+.38*smooth(0,1.5,v.y))*(v.y > H*.45 ? .75 : 1),sway(v)])
  for (let i = 0; i < 9; i += far ? 3 : 1) {
    const y = H*(.42+.45*i/9+r()*.04), az = r()*TAU, el = .55+r()*.5, len = Rc*(.5+r()*.5)*(1.1-.4*i/9)
    const o = V(0,y,0).add(bend(y)), d = V(Math.cos(az)*Math.cos(el),Math.sin(el),Math.sin(az)*Math.cos(el))
    const mid = o.clone().addScaledVector(d,len*.5).add(V(0,len*.06,0)), end = o.clone().addScaledVector(d,len)
    const bp = [o,mid,end]
    bp.seg = 1.75
    tube(m,bp,[.055,.035,.012],4,'aspenBark',v => [.7,sway(v)])
  }
  crown(m,r,far ? 34 : 170,c,a,b,far ? 2.4 : .95,far ? 'aspenMass' : 'aspen',far ? 0 : .02,.15)
  return m.build()
}

function oak(far) {
  const m = builder(), r = rng(far ? 37 : 31), H = 4, Rc = 2.4
  const sway = v => [0,.04*Math.pow(clamp(v.y/H),2),0]
  if (!far) for (let i = 0; i < 6; i++) {
    const az = r()*TAU, d = r()*Rc*.35, o = V(Math.cos(az)*d,0,Math.sin(az)*d)
    const tip = o.clone().add(V(Math.cos(az)*.6,H*(.45+r()*.25),Math.sin(az)*.6))
    const bp = [o,o.clone().lerp(tip,.5).add(V((r()-.5)*.3,0,(r()-.5)*.3)),tip]
    bp.seg = 1.5
    tube(m,bp,[.07,.05,.02],4,'oakBark',v => [.45,sway(v)])
  }
  const blobs = far ? 3 : 5
  for (let i = 0; i < blobs; i++) {
    const az = i/blobs*TAU+r(), d = i ? Rc*(.3+r()*.3) : 0, hh = H*(i ? .55+r()*.3 : .9)
    const c = V(Math.cos(az)*d,hh*.5,Math.sin(az)*d), a = Rc*(.5+r()*.2)*(i ? 1 : 1.1), b = hh*.55
    const n = Math.round((far ? 34 : 95)*(i ? .7 : 1.2)/blobs*2.2)
    crown(m,r,n,c,a,b,far ? 1.7 : .62,far ? 'oakMass' : 'oak',far ? 0 : .006,.5,.25)
  }
  return m.build()
}

// Standing dead conifer: a weathered grey spar with a broken top and short bare limbs.
function snag(far) {
  const m = builder(), r = rng(far ? 43 : 41), H = 16
  const sway = v => [0,.02*Math.pow(clamp(v.y/H),2),0]
  const pts = [], rad = []
  for (let y = 0; y <= H+.01; y += far ? H/2 : 2) { pts.push(V(.05*Math.sin(y*.4),y,0)); rad.push(.26*(1-.8*y/H)+.1*Math.exp(-y*2)) }
  pts.seg = 4
  tube(m,pts,rad,far ? 4 : 7,'oakBark',v => [.75+.25*smooth(0,3,v.y),sway(v)])
  const limbs = far ? 6 : 26
  for (let i = 0; i < limbs; i++) {
    const t = .25+.7*i/limbs+r()*.03, y = H*t, az = r()*TAU, len = (.4+r()*.9)*(1.25-t)*(r() < .25 ? .35 : 1)
    const droop = -.15-r()*.5, o = V(0,y,0)
    const d = V(Math.cos(az)*Math.cos(droop),Math.sin(droop),Math.sin(az)*Math.cos(droop))
    tube(m,[o,o.clone().addScaledVector(d,len)],[.045*(1.2-t),.01],3,'oakBark',v => [.8,sway(v)])
  }
  return m.build()
}

// ---------- material ----------

function treeShader(s,depth=false) {
  Object.assign(s.uniforms,this.userData.u)
  s.vertexShader = s.vertexShader
    .replace('#include <common>',`#include <common>
attribute vec4 aux;
uniform float tTime;
uniform vec2 tLod;
uniform float tKind;
uniform vec2 seasonLeaves;
varying float vFade;
varying float vLeaf;
varying float vLeafDrop;
varying float vGrove;`)
    .replace('#include <begin_vertex>',`#include <begin_vertex>
vec4 tBase = modelMatrix*instanceMatrix*vec4(0.,0.,0.,1.);
vFade = smoothstep(tLod.x,tLod.y,distance(tBase.xyz,cameraPosition));
vLeaf = aux.x;
vLeafDrop = 0.;
vGrove = 0.;
if (tKind > .5 && aux.x > .5) {
  float tKeep = tKind < 1.5 ? seasonLeaves.x : seasonLeaves.y;
  vLeafDrop = step(tKeep,fract(aux.w+dot(tBase.xz,vec2(.278,.141))));
  vec2 tCell = floor((tBase.xz+4.*sin(tBase.zx*.09))/44.);
  vGrove = fract(sin(dot(mod(tCell,289.),vec2(12.9898,78.233)))*4375.13);
}
float tPh = dot(tBase.xz,vec2(.071,.053));
transformed.xz += aux.y*vec2(sin(tTime*.83+tPh)+.4*sin(tTime*2.1+tPh*1.9),cos(tTime*.71+tPh*1.3)+.4*sin(tTime*1.7+tPh*.7));
transformed += aux.z*sin(tTime*11.+dot(position,vec3(7.1,5.3,6.7)))*normalize(normal+vec3(.3,0.,.2));`)
    .replace('#include <color_vertex>',`#include <color_vertex>
#ifdef USE_INSTANCING_COLOR
vColor.rgb = color.rgb*mix(vec3(1.),instanceColor.rgb,aux.x);
#endif`)
  s.fragmentShader = s.fragmentShader
    .replace('#include <common>',`#include <common>
uniform float tFar;
uniform float tTrans;
uniform float tKind;
uniform vec2 seasonColor;
varying float vFade;
varying float vLeaf;
varying float vLeafDrop;
varying float vGrove;`)
    .replace('#include <clipping_planes_fragment>',`#include <clipping_planes_fragment>
if (vLeafDrop > .5) discard;
${depth ? '' : `
float tN = fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))));
if (tFar > .5 ? tN >= vFade : tN < vFade) discard;`}`)
  if (depth) return
  s.fragmentShader = s.fragmentShader
    .replace('#include <color_fragment>',`#include <color_fragment>
if (vLeaf > .5 && tKind > .5) {
  bool aspen = tKind < 1.5;
  float change = aspen ? seasonColor.x : seasonColor.y;
  float fallAmount = smoothstep(0.,1.,change*1.65-vGrove*.65);
  // Aspen clones turn as a patchwork from lime through yellow-green to deep gold; a few hold green at peak.
  if (aspen && fract(vGrove*7.13) < .1) fallAmount *= .4;
  vec3 fall = aspen
    ? (vGrove < .35
      ? mix(vec3(.62,.84,.16),vec3(.86,.86,.12),vGrove/.35)
      : mix(vec3(1.,.76,.10),vec3(1.,.55,.035),(vGrove-.35)/.65))
    : mix(vec3(.91,.34,.062),vec3(.69,.085,.044),vGrove);
  float leafLight = dot(diffuseColor.rgb,vec3(.2126,.7152,.0722));
  diffuseColor.rgb = mix(diffuseColor.rgb,fall*min(leafLight*2.35,.90),fallAmount);
}`)
    .replace('#include <normal_fragment_begin>',`#include <normal_fragment_begin>
#ifdef DOUBLE_SIDED
normal *= faceDirection;
nonPerturbedNormal = normal;
#endif`)
    .replace('#include <lights_fragment_end>',`#include <lights_fragment_end>
reflectedLight.directSpecular *= .15;
reflectedLight.indirectSpecular *= .3;
#if NUM_DIR_LIGHTS > 0
{
  vec3 tL = directionalLights[0].direction;
  float tB = pow(saturate(dot(-geometryViewDir,tL)),4.);
  float tW = saturate(.6-.6*dot(normal,tL));
  vec3 tT = mix(diffuseColor.rgb,diffuseColor.rgb*diffuseColor.rgb*5.,.65);
  reflectedLight.directDiffuse += tT*directionalLights[0].color*RECIPROCAL_PI*(tB*tTrans+.15)*tW*vLeaf;
}
#endif`)
}

// ---------- forest ----------

const KINDS = [
  {H:20,R:3.4,make:conifer,color:'#ffffff',lean:.035,trans:.3},
  {H:14,R:2.3,make:aspen,color:'#ffffff',lean:.06,trans:1},
  {H:4,R:2.4,make:oak,color:'#ffffff',lean:0,trans:.7},
  {H:16,R:2.6,make:snag,color:new T.Color(2,2,2.1),lean:.05,trans:0}
]
const SNAG = 3

// Standing dead conifers thicken from the Empire Pass climb to the summit.
const deadShare = y => .025+.05*smooth(2380,2650,y)

export function forest(initialLod,season) {
  let lod = [...initialLod]
  const atlas = paintAtlas()
  const group = new T.Group()
  group.name = 'forest'
  const time = {value:0}
  const cam = V(), last = V(), inv = new T.Matrix4()
  let seen = false, pending = null
  const kinds = KINDS.map((spec,kind) => {
    const lods = [0,1].map(far => {
      const material = new T.MeshStandardMaterial({map:atlas,color:spec.color,vertexColors:true,alphaTest:.5,
        alphaToCoverage:true,side:T.DoubleSide,roughness:.88,metalness:0})
      material.userData.u = {...season,tTime:time,tLod:{value:new T.Vector2(...lod)},tFar:{value:far},
        tTrans:{value:spec.trans},tKind:{value:kind}}
      material.onBeforeCompile = shader => treeShader.call(material,shader)
      const depth = !far && kind ? new T.MeshDepthMaterial({map:atlas,alphaTest:.5,
        side:T.DoubleSide,depthPacking:T.RGBADepthPacking}) : undefined
      if (depth) {
        depth.userData.u = material.userData.u
        depth.onBeforeCompile = shader => treeShader.call(depth,shader,true)
      }
      return {geometry:spec.make(!!far),material,depth,mesh:null}
    })
    return {spec,lods,cap:0,n:0,mat:null,col:null,pos:null}
  })
  const sync = renderer => {
    if (!pending || pending.frame === renderer.info.render.frame) return
    kinds.forEach((k,i) => k.lods.forEach((l,j) => { l.mesh.count = pending.counts[i*2+j] }))
    pending = null
  }
  const grow = (k,n) => {
    if (n <= k.cap) return
    const cap = Math.max(256,2**Math.ceil(Math.log2(n)))
    const mat = new Float32Array(cap*16), col = new Float32Array(cap*3), pos = new Float32Array(cap*3)
    if (k.mat) { mat.set(k.mat); col.set(k.col); pos.set(k.pos) }
    Object.assign(k,{cap,mat,col,pos})
    k.lods.forEach((l,far) => {
      if (l.mesh) { group.remove(l.mesh); l.mesh.dispose() }
      const mesh = l.mesh = new T.InstancedMesh(l.geometry,l.material,cap)
      mesh.instanceMatrix.setUsage(T.DynamicDrawUsage)
      mesh.instanceColor = new T.InstancedBufferAttribute(new Float32Array(cap*3),3).setUsage(T.DynamicDrawUsage)
      mesh.count = 0
      mesh.frustumCulled = false
      mesh.castShadow = !far
      if (l.depth) mesh.customDepthMaterial = l.depth
      mesh.receiveShadow = true
      mesh.onBeforeShadow = sync
      mesh.onBeforeRender = sync
      group.add(mesh)
    })
  }
  const partition = frame => {
    const near2 = lod[1]**2, far2 = lod[0]**2, counts = []
    for (const k of kinds) {
      const [a,b] = k.lods.map(l => l.mesh), am = a.instanceMatrix.array, bm = b.instanceMatrix.array
      const ac = a.instanceColor.array, bc = b.instanceColor.array
      let na = 0, nb = 0
      for (let i = 0; i < k.n; i++) {
        const dx = k.pos[i*3]-cam.x, dy = k.pos[i*3+1]-cam.y, dz = k.pos[i*3+2]-cam.z, d2 = seen ? dx*dx+dy*dy+dz*dz : 1e12
        if (d2 < near2) {
          for (let j = 0; j < 16; j++) am[na*16+j] = k.mat[i*16+j]
          ac[na*3] = k.col[i*3]; ac[na*3+1] = k.col[i*3+1]; ac[na*3+2] = k.col[i*3+2]
          na++
        }
        if (d2 > far2) {
          for (let j = 0; j < 16; j++) bm[nb*16+j] = k.mat[i*16+j]
          bc[nb*3] = k.col[i*3]; bc[nb*3+1] = k.col[i*3+1]; bc[nb*3+2] = k.col[i*3+2]
          nb++
        }
      }
      ;[[a,na],[b,nb]].forEach(([mesh,n]) => {
        if (!n) return
        for (const [attr,size] of [[mesh.instanceMatrix,16],[mesh.instanceColor,3]]) {
          attr.clearUpdateRanges()
          attr.addUpdateRange(0,n*size)
          attr.needsUpdate = true
        }
      })
      counts.push(na,nb)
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
    if (!seen || cam.distanceToSquared(last) > 9) {
      seen = true
      last.copy(cam)
      partition(renderer.info.render.frame)
    }
  }
  group.add(hook)
  kinds.forEach(k => grow(k,1))
  const m = new T.Matrix4(), q = new T.Quaternion(), e = new T.Euler(), p = V(), sc = V()
  const tints = [
    (r,t,o) => {
      const b = .8+r()*.4, h = r()-.5
      if (r() < deadShare(t.y)) return [8*b,2.2*b,1.3*b]
      o[0] = b*(1-.12*h); o[1] = b*(1+.03*h); o[2] = b*(1+.16*h)
      return o
    },
    (r,t,o) => {
      const c = rng(Math.floor(t.x/38)*7919^Math.floor(t.z/38)*104729), y = c()-.5, b = .88+.22*c()+.12*r()
      o[0] = b*(1+.16*y); o[1] = b*(1+.03*y); o[2] = b*(1-.2*y)
      return o
    },
    (r,t,o) => {
      const b = .8+r()*.35, maple = r() < .2
      o[0] = b*(maple ? 1.12 : 1); o[1] = b*(maple ? 1.08 : 1); o[2] = b*(maple ? .8 : .95)
      return o
    },
    (r,t,o) => {
      o[0] = o[1] = o[2] = .85+r()*.3
      return o
    }
  ]
  const tint = [0,0,0]
  const kindOf = t => {
    const kind = t.kind === 1 || t.kind === 2 ? t.kind : 0
    if (kind) return kind
    return rng((t.seed|0)^0x5bd1e995)() < deadShare(t.y)*.9 ? SNAG : 0
  }
  return {
    group,
    setLod(value) {
      lod = [...value]
      for (const k of kinds) for (const l of k.lods) l.material.userData.u.tLod.value.set(...lod)
      seen = false
    },
    set(list) {
      const counts = KINDS.map(() => 0)
      for (const t of list) counts[kindOf(t)]++
      kinds.forEach((k,i) => { grow(k,counts[i]); k.n = 0 })
      for (const t of list) {
        const kind = kindOf(t), k = kinds[kind], i = k.n++, r = rng((t.seed|0)*2654435761)
        const {H,R:Rc,lean} = k.spec, l = r()*lean, la = r()*TAU
        e.set(Math.cos(la)*l,r()*TAU,Math.sin(la)*l,'ZXY')
        q.setFromEuler(e)
        sc.set(t.r/Rc*(.9+r()*.2),t.h/H,t.r/Rc*(.9+r()*.2))
        p.set(t.x,t.y-.15-.01*t.h,t.z)
        m.compose(p,q,sc).toArray(k.mat,i*16)
        k.col.set(tints[kind](r,t,tint),i*3)
        k.pos[i*3] = t.x; k.pos[i*3+1] = t.y+t.h*.4; k.pos[i*3+2] = t.z
      }
      partition(-1)
    },
    dispose() {
      group.removeFromParent()
      for (const k of kinds) for (const l of k.lods) {
        l.mesh?.dispose(); l.geometry.dispose(); l.material.dispose(); l.depth?.dispose()
      }
      hook.geometry.dispose()
      hook.material.dispose()
      atlas.dispose()
    }
  }
}

// ---------- ground ----------

function paintGround(kind,seed) {
  const N = 1024, r = rng(seed), c = document.createElement('canvas')
  c.width = c.height = N
  const g = c.getContext('2d')
  const each = (n,m,fn) => { for (let i = 0; i < n; i++) { const x = r()*N, y = r()*N; wrapped(0,0,N,N,x,y,m,(px,py) => fn(px,py,i)) } }
  const blobs = (n,min,max,colors,alpha) => each(n,max,(x,y) => {
    const rad = min+r()*(max-min), col = pick(r,colors), gr = g.createRadialGradient(x,y,0,x,y,rad)
    gr.addColorStop(0,rgb(col,1,alpha)); gr.addColorStop(1,rgb(col,1,0))
    g.fillStyle = gr; g.fillRect(x-rad,y-rad,rad*2,rad*2)
  })
  const strokes = (n,min,max,colors,width,alpha,m=40,curl=0) => {
    const buckets = colors.map(() => [])
    each(n,m,(x,y) => {
      const a = r()*TAU, l = min+r()*(max-min)
      buckets[r()*colors.length|0].push(x,y,x+Math.cos(a)*l,y+Math.sin(a)*l,curl*(r()-.5))
    })
    g.lineWidth = width
    g.lineCap = 'round'
    buckets.forEach((b,i) => {
      g.strokeStyle = rgb(colors[i],1,alpha)
      g.beginPath()
      for (let k = 0; k < b.length; k += 5) {
        g.moveTo(b[k],b[k+1])
        g.quadraticCurveTo((b[k]+b[k+2])/2+b[k+4]*(b[k+3]-b[k+1]),(b[k+1]+b[k+3])/2-b[k+4]*(b[k+2]-b[k]),b[k+2],b[k+3])
      }
      g.stroke()
    })
  }
  const pebbles = (n,min,max,colors) => each(n,max*2,(x,y) => {
    const rad = min+r()*(max-min), col = pick(r,colors), ry = rad*(.55+r()*.35), a = r()*TAU
    g.fillStyle = 'rgba(20,16,12,.45)'
    g.beginPath(); g.ellipse(x+rad*.25,y+rad*.3,rad*1.05,ry*1.05,a,0,TAU); g.fill()
    const gr = g.createRadialGradient(x-rad*.3,y-rad*.3,0,x,y,rad)
    gr.addColorStop(0,rgb(col,1.25)); gr.addColorStop(1,rgb(col,.8))
    g.fillStyle = gr
    g.beginPath(); g.ellipse(x,y,rad,ry,a,0,TAU); g.fill()
  })
  const tufts = (n,blades,min,max,colors,spread) => {
    const buckets = colors.map(() => [])
    each(n,max+spread,(x,y) => {
      for (let i = 0; i < blades; i++) {
        const a = r()*TAU, l = min+r()*(max-min), ox = (r()-.5)*spread, oy = (r()-.5)*spread
        buckets[r()*colors.length|0].push(x+ox,y+oy,x+ox+Math.cos(a)*l,y+oy+Math.sin(a)*l)
      }
    })
    g.lineWidth = 1.3
    buckets.forEach((b,i) => {
      g.strokeStyle = colors[i]
      g.beginPath()
      for (let k = 0; k < b.length; k += 4) { g.moveTo(b[k],b[k+1]); g.lineTo(b[k+2],b[k+3]) }
      g.stroke()
    })
  }
  if (kind === 'floor') {
    g.fillStyle = '#463a2e'; g.fillRect(0,0,N,N)
    blobs(500,30,140,['#3a3027','#544637','#4d4334','#5e5141','#3f382b'],.35)
    blobs(900,4,18,['#2e261e','#615342','#6b604c'],.4)
    strokes(5000,1,3,['#2a221a','#6f604c','#827257','#3a3026'],1.6,.7)
    strokes(9000,6,16,['#6f5136','#7e6043','#5a432e','#65553f','#8c6e4c','#4a3a2b','#9a7b56'],1.3,.75,20,.3)
    strokes(160,20,80,['#3b2d22','#56432f','#4a3a2c'],2.4,.9,90,.4)
    each(120,14,(x,y) => { g.fillStyle = rgb(pick(r,['#8a7646','#6f5d38','#9a8650','#7a6a3e']),1,.85); g.beginPath(); g.ellipse(x,y,4+r()*4,2+r()*3,r()*TAU,0,TAU); g.fill() })
    tufts(120,10,8,26,['#55602f','#66703a','#7a7a48','#4a5328','#8a8456'],10)
    blobs(40,10,26,['#56622e','#4c5a2a'],.5)
    pebbles(70,3,12,['#7d7a72','#8e8a80','#6e6a62','#9a948a'])
    each(14,20,(x,y) => {
      const a = r()*TAU
      g.save(); g.translate(x,y); g.rotate(a)
      g.fillStyle = '#4a3322'; g.beginPath(); g.ellipse(0,0,13,6,0,0,TAU); g.fill()
      g.strokeStyle = '#6e5036'; g.lineWidth = 1.2
      for (let i = -10; i < 12; i += 4) { g.beginPath(); g.arc(i,0,5,-1,1); g.stroke() }
      g.restore()
    })
  } else {
    g.fillStyle = '#6a6045'; g.fillRect(0,0,N,N)
    blobs(500,30,150,['#5b523a','#7a704f','#666844','#544d37','#80775a'],.35)
    blobs(600,3,12,['#4a4231','#8a8064'],.5)
    strokes(26000,8,30,['#a39668','#8e8659','#b0a273','#7c7b4c','#6a7140','#5b6536','#958a5e','#5a5338'],1.2,.75,30,.6)
    each(42,50,(x,y) => {
      const rad = 16+r()*30
      g.fillStyle = 'rgba(40,38,28,.45)'
      g.beginPath(); g.ellipse(x+rad*.3,y+rad*.3,rad,rad*.85,0,0,TAU); g.fill()
      for (let i = 0; i < rad*5; i++) {
        const a = r()*TAU, d = Math.sqrt(r())*rad, s = 2+r()*4
        const lit = clamp(.75+.4*(-Math.cos(a)-Math.sin(a))*d/rad*.6+.2*r())
        g.fillStyle = rgb(pick(r,['#7f8a6e','#95a083','#6c775c','#a5ad94','#87907a']),lit)
        g.beginPath(); g.arc(x+Math.cos(a)*d,y+Math.sin(a)*d,s,0,TAU); g.fill()
      }
    })
    strokes(9000,8,24,['#b8aa7c','#9c9466','#a8a070','#7a8048'],1,.6,30,.5)
    pebbles(60,2,9,['#8a857a','#a09a8e','#77736a'])
  }
  const tex = new T.CanvasTexture(c)
  tex.wrapS = tex.wrapT = T.RepeatWrapping
  tex.colorSpace = T.SRGBColorSpace
  tex.anisotropy = 8
  return tex
}

export function groundMaterial() {
  const floor = paintGround('floor',91), meadow = paintGround('meadow',57)
  const material = new T.MeshStandardMaterial({map:floor,roughness:1,metalness:0})
  material.onBeforeCompile = s => {
    s.uniforms.gMeadow = {value:meadow}
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>',`#include <common>
uniform sampler2D gMeadow;
float gHash(vec2 p){vec3 q=fract(vec3(p.xyx)*.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
float gNoise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
  return mix(mix(gHash(i),gHash(i+vec2(1,0)),f.x),mix(gHash(i+vec2(0,1)),gHash(i+1.),f.x),f.y);}`)
      .replace('#include <map_fragment>',`
vec2 gUv = vMapUv, gUv2 = mat2(.8,-.6,.6,.8)*gUv*.37+.31;
float gM = smoothstep(.4,.66,gNoise(gUv*.09)*.6+gNoise(gUv*.31)*.3+gNoise(gUv*1.3)*.1);
vec3 gA = mix(texture2D(map,gUv).rgb,texture2D(map,gUv2).rgb,.35);
vec3 gB = mix(texture2D(gMeadow,gUv).rgb,texture2D(gMeadow,gUv2).rgb,.35);
diffuseColor.rgb *= mix(gA,gB,gM)*(.8+.4*gNoise(gUv*.5+7.));`)
  }
  material.customProgramCacheKey = () => 'velo-ground'
  material.addEventListener('dispose',() => { floor.dispose(); meadow.dispose() })
  return material
}
