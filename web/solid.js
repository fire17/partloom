// Retain one indexed model on the GPU. Camera and plane edits touch only uniforms.
// The software renderer remains available for low-memory / WebGL-disabled browsers.
import { ground, render, shaded } from './render.js'
import { dot } from './space.js'

function build(gl) {
  const prog = gl.createProgram()
  function shader(kind, text) {
    const obj = gl.createShader(kind)
    gl.shaderSource(obj, '#version 300 es\n' + text)
    gl.compileShader(obj)
    if (!gl.getShaderParameter(obj, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(obj))
    gl.attachShader(prog, obj)
    gl.deleteShader(obj)
  }
  shader(
    gl.VERTEX_SHADER,
    `
    layout(location=0) in vec3 coord;
    layout(location=1) in vec3 normal;
    uniform vec3 rightDir, upDir, eyeDir, magnify, center, origin, wing, lengthwise;
    uniform vec2 pan;
    uniform int pass;
    out vec3 world;
    out vec3 smoothN;
    vec3 rot(vec3 p){return vec3(dot(p,rightDir),dot(p,upDir),dot(p,eyeDir));}
    void main(){
      if(pass==2){
        vec2 corner=vec2(float(gl_VertexID&1),float(gl_VertexID>>1))*2.-1.;
        world=origin+wing*corner.x+lengthwise*corner.y;
      }else world=coord-center;
      smoothN=rot(normal);
      gl_Position=vec4(rot(world)*magnify+vec3(pan,0.),1.);
    }`
  )
  shader(
    gl.FRAGMENT_SHADER,
    `
    precision highp float;
    precision highp int;
    in vec3 world;
    in vec3 smoothN;
    uniform vec4 planes[6];
    uniform int count, activePlane, pass;
    uniform vec3 tint,rightDir,upDir,eyeDir;
    uniform float height,px;
    uniform bool fluted;
    out vec4 frag;
    void main(){
      vec3 facet=normalize(cross(dFdx(world),dFdy(world)));
      vec4 p=vec4(world,1.);
      if(pass==1){
        if(dot(p,planes[activePlane])<=0.)discard;
        frag=vec4(0.);
        return;
      }
      float nearCut=1e10;
      for(int i=0;i<6;i++){
        if(i>=count)break;
        if(pass==2&&i==activePlane)continue;
        float d=dot(p,planes[i]);
        if(d>0.)discard;
        nearCut=min(nearCut,-d);
      }
      if(pass==2){
        float band=mod((gl_FragCoord.x-gl_FragCoord.y)/px,8.);
        frag=vec4(mix(vec3(.13,.64,.62),vec3(.55,1.,.9),smoothstep(6.,7.,band)*.76),1.);
        return;
      }
      vec3 n=normalize(smoothN);
      vec3 face=vec3(dot(facet,rightDir),dot(facet,upDir),dot(facet,eyeDir));
      if(dot(n,face)<.88 && (!fluted||abs(facet.z)>.999))n=face;
      float key=max(0.,dot(n,vec3(-.59,.6,.54)));
      float rim=max(0.,dot(n,vec3(.87,.38,-.22)));
      float spec=pow(max(0.,dot(n,vec3(-.365,.36,.862))),18.);
      float ao=.74+.26*clamp(n.z*1.4+.25,0.,1.);
      float h=world.z/height+.5;
      float k=(.38+.12*n.y+.67*key+.41*rim*rim)*ao*(.84+.16*min(1.,h*3.));
      float edge=1.-abs(n.z);
      float shine=spec*.17+pow(rim,5.)*.25+edge*edge*edge*edge*.085+.006*sin(world.z*17.);
      vec3 color=tint*k*vec3(1.,.67+.33*k,.73+.27*k)+vec3(1.,.94,.84)*shine;
      if(count>0&&!gl_FrontFacing)color=mix(color,tint*.42,.6);
      if(nearCut<.00001*height)color=vec3(.56,.96,.89);
      frag=vec4(color,1.);
    }`
  )
  gl.linkProgram(prog)
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(prog))
  gl.useProgram(prog)
  const loc = Object.fromEntries(
    'rightDir upDir eyeDir magnify center pan tint height count planes[0] pass activePlane origin wing lengthwise px fluted'
      .split(' ')
      .map((k) => [k, gl.getUniformLocation(prog, k)])
  )
  const pos = gl.createBuffer(),
    norm = gl.createBuffer(),
    indices = gl.createBuffer()
  function attrib(i, b, data) {
    gl.bindBuffer(gl.ARRAY_BUFFER, b)
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW)
    gl.vertexAttribPointer(i, 3, gl.FLOAT, false, 0, 0)
    gl.enableVertexAttribArray(i)
  }
  let last, num
  return (mesh, hex, cuts, f) => {
    if (last !== mesh) {
      const m = shaded(mesh)
      attrib(0, pos, m.pos)
      attrib(1, norm, m.ns)
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indices)
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, m.faces, gl.STATIC_DRAW)
      num = m.faces.length
      last = mesh
    }
    const { w, h, right, down, eye, scale, ox, oy } = f
    gl.viewport(0, 0, w, h)
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT | gl.STENCIL_BUFFER_BIT)
    gl.enable(gl.DEPTH_TEST)
    gl.uniform3fv(loc.rightDir, right)
    gl.uniform3fv(
      loc.upDir,
      down.map((x) => -x)
    )
    gl.uniform3fv(loc.eyeDir, eye)
    gl.uniform3f(loc.magnify, (2 * scale) / w, (2 * scale) / h, -1 / Math.hypot(...mesh.size))
    gl.uniform3f(loc.center, 0, 0, mesh.size[2] / 2)
    gl.uniform2f(loc.pan, (2 * ox) / w - 1, 1 - (2 * oy) / h)
    gl.uniform3fv(
      loc.tint,
      hex.match(/[0-9a-f]{2}/gi).map((x) => parseInt(x, 16) / 255)
    )
    gl.uniform1f(loc.height, mesh.size[2])
    gl.uniform1f(loc.px, w / gl.canvas.clientWidth)
    gl.uniform1i(loc.fluted, mesh.fluted ? 1 : 0)
    gl.uniform1i(loc.count, cuts.length)
    if (cuts.length)
      gl.uniform4fv(
        loc['planes[0]'],
        cuts.flatMap((p) => p.eq)
      )
    gl.uniform1i(loc.pass, 0)
    gl.drawElements(gl.TRIANGLES, num, gl.UNSIGNED_INT, 0)
    // A non-zero winding count in the discarded half-space marks material
    // at this plane. Through-holes stay open. Clip caps against all other planes.
    for (let i = 0; i < cuts.length; i++) {
      const p = cuts[i]
      if (dot(p.eq, eye) <= 0.0001) continue
      gl.uniform1i(loc.activePlane, i)
      gl.uniform1i(loc.pass, 1)
      gl.clear(gl.STENCIL_BUFFER_BIT)
      gl.enable(gl.STENCIL_TEST)
      gl.disable(gl.DEPTH_TEST)
      gl.colorMask(false, false, false, false)
      gl.stencilFunc(gl.ALWAYS, 0, 255)
      gl.stencilOpSeparate(gl.FRONT, gl.KEEP, gl.KEEP, gl.INCR_WRAP)
      gl.stencilOpSeparate(gl.BACK, gl.KEEP, gl.KEEP, gl.DECR_WRAP)
      gl.drawElements(gl.TRIANGLES, num, gl.UNSIGNED_INT, 0)
      gl.enable(gl.DEPTH_TEST)
      gl.colorMask(true, true, true, true)
      gl.stencilOp(gl.KEEP, gl.KEEP, gl.KEEP)
      gl.stencilFunc(gl.NOTEQUAL, 0, 255)
      gl.uniform1i(loc.pass, 2)
      gl.uniform3fv(loc.origin, p.origin)
      gl.uniform3fv(loc.wing, p.edges[0])
      gl.uniform3fv(loc.lengthwise, p.edges[1])
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
      gl.disable(gl.STENCIL_TEST)
    }
  }
}
export function stageRenderer(canvas, refresh) {
  const layer = document.createElement('canvas')
  layer.id = 'solid'
  layer.setAttribute('aria-hidden', 'true')
  canvas.after(layer)
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  let paint
  function init() {
    try {
      const gl = layer.getContext('webgl2', {
        antialias: true,
        alpha: true,
        stencil: true,
        preserveDrawingBuffer: false,
      })
      if (gl?.getContextAttributes()?.stencil) paint = build(gl)
    } catch (e) {
      console.warn('Studio fallback', e.message)
    }
  }
  layer.addEventListener('webglcontextlost', (e) => {
    e.preventDefault()
    paint = null
    refresh()
  })
  layer.addEventListener('webglcontextrestored', () => {
    init()
    refresh()
  })
  init()
  return (mesh, color, view, fast, frame) => {
    const cpu = !paint || view.xray || view.wire
    layer.hidden = !!cpu
    if (!cpu) {
      const { w, h } = frame
      if (layer.width !== w || layer.height !== h) {
        layer.width = w
        layer.height = h
      }
      ctx.clearRect(0, 0, w, h)
      ground(ctx, w, h, view, frame, mesh.size)
      try {
        paint(mesh, color, view.cuts, frame)
        return
      } catch (e) {
        console.warn('Studio fallback', e.message)
        paint = null
        layer.hidden = true
      }
    }
    render(canvas, mesh, color, view, false, fast, frame)
  }
}
