import { point, transformMesh, joinMeshes } from '../shared/motion.js'
import { render, home } from './render.js'
import { fit } from '../shared/geometry.js'
export const paints = ['#ff9349', '#48dccc', '#aca1ff', '#fad265', '#739ffc', '#eb8499', '#b2dc7c']
function program(gl) {
  const prog = gl.createProgram()
  function compile(kind, src) {
    const shader = gl.createShader(kind)
    gl.shaderSource(shader, src)
    gl.compileShader(shader)
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(shader))
    gl.attachShader(prog, shader)
    gl.deleteShader(shader)
  }
  compile(
    gl.VERTEX_SHADER,
    `#version 300 es
 layout(location=0) in vec3 pos;
 uniform mat4 pose;
 uniform vec3 origin;
 uniform vec3 scale;
 uniform vec4 a;
 out vec3 p;
 void main(){
  vec3 q=(pose*vec4(pos,1.)).xyz-origin;
  float v=q.x*a.y+q.y*a.x;
  p=vec3(q.x*a.x-q.y*a.y,q.z*a.z+v*a.w,q.z*a.w-v*a.z);
  gl_Position=vec4(p*scale,1.);
 }`
  )
  compile(
    gl.FRAGMENT_SHADER,
    `#version 300 es
 precision highp float;
 in vec3 p;
 uniform vec4 color;
 out vec4 frag;
 void main(){
   vec3 n=normalize(cross(dFdx(p),dFdy(p)));
   float key=max(0.,dot(n,normalize(vec3(-.58,.65,.58))));
   float spec=pow(max(0.,dot(n,normalize(vec3(-.38,.37,.86)))),26.);
   float rim=pow(1.-abs(n.z),3.);
   float bounce=max(0.,dot(n,normalize(vec3(.84,.26,-.18))));
   vec3 c=color.rgb*(.38+key*.71+bounce*.39+n.y*.1)+vec3(spec*.37+rim*.1+bounce*bounce*.18);
   if(color.a<.99)c=mix(c,color.rgb,.85);
   frag=vec4(c,color.a);
 }`
  )
  gl.linkProgram(prog)
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(prog))
  gl.useProgram(prog)
  return prog
}
export function motionView(canvas, leaders) {
  const gl = canvas.getContext('webgl2', { antialias: true, alpha: true, preserveDrawingBuffer: true })
  const view = { yaw: 0.29, tilt: 0.84, zoom: 1 }
  let prog,
    buffers = new Map(),
    loc
  if (gl) {
    prog = program(gl)
    loc = Object.fromEntries(
      ['a', 'origin', 'scale', 'pose', 'color'].map((k) => [k, gl.getUniformLocation(prog, k)])
    )
    gl.enable(gl.DEPTH_TEST)
    gl.enable(gl.BLEND)
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA)
  }
  function drawMesh(mesh, mat, tint, alpha) {
    let info = buffers.get(mesh)
    if (!info) {
      const v = gl.createBuffer(),
        i = gl.createBuffer()
      gl.bindBuffer(gl.ARRAY_BUFFER, v)
      gl.bufferData(gl.ARRAY_BUFFER, mesh.pos, gl.STATIC_DRAW)
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, i)
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, mesh.faces, gl.STATIC_DRAW)
      info = { v, i }
      buffers.set(mesh, info)
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, info.v)
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, info.i)
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0)
    gl.enableVertexAttribArray(0)
    gl.uniformMatrix4fv(loc.pose, false, mat)
    gl.uniform4f(loc.color, ...tint.match(/[0-9a-f]{2}/gi).map((x) => parseInt(x, 16) / 255), alpha)
    gl.drawElements(gl.TRIANGLES, mesh.faces.length, gl.UNSIGNED_INT, 0)
  }
  function draw(items, ghosts, origin, diameter, paths) {
    const w = canvas.clientWidth,
      h = canvas.clientHeight
    if (!w || !h || !items.length) return
    const d = gl ? Math.min(2, devicePixelRatio, 1900 / w) : Math.min(1, 620 / w)
    if (canvas.width !== Math.round(w * d) || canvas.height !== Math.round(h * d)) {
      canvas.width = Math.round(w * d)
      canvas.height = Math.round(h * d)
    }
    const { yaw, tilt, zoom } = view
    const c = Math.cos(yaw),
      s = Math.sin(yaw),
      u = Math.cos(tilt),
      v = Math.sin(tilt)
    const scale = (0.79 * zoom * Math.min(w, h)) / diameter
    const project = (xyz) => {
      const [x, y, z] = xyz.map((n, i) => n - origin[i])
      return [w / 2 + scale * (x * c - y * s), h / 2 - scale * (z * u + v * (s * x + c * y))]
    }
    const layer = leaders.getContext('2d')
    leaders.width = Math.round(w * d)
    leaders.height = Math.round(h * d)
    layer.scale(d, d)
    if (gl) {
      const keep = new Set([...items, ...ghosts].map((x) => x.mesh))
      for (const [m, b] of buffers)
        if (!keep.has(m)) {
          gl.deleteBuffer(b.v)
          gl.deleteBuffer(b.i)
          buffers.delete(m)
        }
      gl.viewport(0, 0, canvas.width, canvas.height)
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)
      gl.uniform4f(loc.a, c, s, u, v)
      gl.uniform3fv(loc.origin, origin)
      gl.uniform3f(loc.scale, (2 * scale) / w, (2 * scale) / h, -0.44 / diameter)
      for (const item of items) drawMesh(item.mesh, item.mat, item.color, 1)
      if (ghosts.length) {
        gl.disable(gl.DEPTH_TEST)
        for (const g of ghosts) drawMesh(g.mesh, g.mat, g.color, 0.78)
        gl.enable(gl.DEPTH_TEST)
      }
    } else {
      const mesh = fit(joinMeshes(items.map((x) => transformMesh(x.mesh, x.mat))))
      render(canvas, mesh, items[0].color, { ...home(), ...view, grid: false }, false, true)
      if (ghosts.length) {
        layer.fillStyle = '#ff385ed9'
        for (const g of ghosts)
          for (let i = 0; i < g.mesh.pos.length; i += 3) {
            const a = project(point(g.mat, ...g.mesh.pos.subarray(i, i + 3)))
            layer.fillRect(a[0] - 2, a[1] - 2, 4, 4)
          }
      }
    }
    for (const { from, to, color, label } of paths) {
      const [x, y] = project(from),
        [a, b] = project(to)
      layer.strokeStyle = color
      layer.lineWidth = 1.5
      layer.setLineDash([4, 4])
      layer.beginPath()
      layer.moveTo(x, y)
      layer.lineTo(a, b)
      layer.stroke()
      layer.setLineDash([])
      layer.fillStyle = '#141920'
      layer.beginPath()
      layer.arc(a, b, 11, 0, 2 * Math.PI)
      layer.fill()
      layer.stroke()
      layer.fillStyle = color
      layer.font = 'bold 12px Heebo'
      layer.textAlign = 'center'
      layer.fillText(label, a, b + 4)
    }
  }
  function dispose() {
    if (!gl) return
    for (const b of buffers.values()) {
      gl.deleteBuffer(b.v)
      gl.deleteBuffer(b.i)
    }
    buffers.clear()
    gl.deleteProgram(prog)
    gl.getExtension('WEBGL_lose_context')?.loseContext()
  }
  return { view, draw, dispose, accelerated: !!gl }
}
