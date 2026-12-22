import * as T from 'three'
import {qualities} from './quality.js'

export function snowfall() {
  const capacity = qualities.high.snowflakes
  const positions = new Float32Array(3*capacity)
  let seed = 41
  for (let i=0;i<positions.length;i++) {
    seed = Math.imul(1664525,seed)+1013904223|0
    positions[i] = (seed>>>0)/4294967296
  }
  const geometry = new T.BufferGeometry()
  geometry.setAttribute('position',new T.BufferAttribute(positions,3))
  const time = {value:0}, pixelRatio = {value:1}
  const material = new T.ShaderMaterial({
    uniforms:{time,pixelRatio},transparent:true,depthWrite:false,
    vertexShader:`
      uniform float time;
      uniform float pixelRatio;
      varying float opacity;
      void main() {
        vec3 span = vec3(24.,12.,24.);
        vec3 motion = time*vec3(.65,-.95,.32);
        motion.x += sin(time*1.8+position.y*30.)*.26;
        vec3 delta = mod(position*span+motion-cameraPosition,span)-span*.5;
        vec4 mv = viewMatrix*vec4(cameraPosition+delta,1.);
        float distanceFromEye = length(delta);
        opacity = smoothstep(.8,2.,distanceFromEye)*(1.-smoothstep(8.,12.,distanceFromEye));
        gl_PointSize = clamp((8.+6.*position.x)/max(.4,-mv.z),1.,4.)*pixelRatio;
        gl_Position = projectionMatrix*mv;
      }`,
    fragmentShader:`
      varying float opacity;
      void main() {
        float disk = 1.-smoothstep(.15,.5,length(gl_PointCoord-.5));
        gl_FragColor = vec4(.91,.95,1.,disk*opacity*.8);
      }`
  })
  const points = new T.Points(geometry,material)
  points.frustumCulled = false
  points.visible = false
  return {points,update(now,height,season,active,quality,ratio) {
    const count = active ? Math.round(quality.snowflakes*T.MathUtils.smoothstep(height,season.snowLine-120,season.snowLine+180)) : 0
    points.visible = count>0
    if (!count) return
    geometry.setDrawRange(0,count)
    time.value = now/1000
    pixelRatio.value = ratio
  }}
}
