// Small demand-driven orthographic renderer. No continuous animation loop,
// GPU context, texture downloads or dependency on a hardware driver.
import { normal } from '../shared/geometry.js'

const cache = new WeakMap()
function normals(mesh) {
  if (cache.has(mesh)) return cache.get(mesh)
  const { pos: v, faces: f } = mesh,
    ns = new Float32Array(v.length),
    flat = new Float32Array(f.length)
  for (let i = 0; i < f.length; i += 3) {
    const [x, y, z] = normal(v, 3 * f[i], 3 * f[i + 1], 3 * f[i + 2])
    flat[i] = x
    flat[i + 1] = y
    flat[i + 2] = z
    for (let j = i; j < i + 3; j++) {
      const k = 3 * f[j]
      ns[k] += x
      ns[k + 1] += y
      ns[k + 2] += z
    }
  }
  for (let i = 0; i < ns.length; i += 3) {
    const l = Math.sqrt(ns[i] ** 2 + ns[i + 1] ** 2 + ns[i + 2] ** 2) || 1
    ns[i] /= l
    ns[i + 1] /= l
    ns[i + 2] /= l
  }
  const result = { ns, flat }
  cache.set(mesh, result)
  return result
}
const clamp = (x, a, b) => Math.min(b, Math.max(a, x))
export const home = () => ({ yaw: 0.54, tilt: 0.34, zoom: 1, x: 0, y: 0, grid: true, wire: false })
export function render(canvas, mesh, hex, view = home(), thumb = false, fast = false) {
  const ctx = canvas.getContext?.('2d'),
    W = canvas.width,
    H = canvas.height
  if (!W || !H) return
  ctx?.clearRect(0, 0, W, H)
  const { pos, faces, size } = mesh,
    { yaw, tilt, zoom } = view
  const c = Math.cos(yaw),
    s = Math.sin(yaw),
    u = Math.cos(tilt),
    v = Math.sin(tilt)
  const pts = new Float32Array(pos.length)
  const center = size[2] / 2
  let xmin = Infinity,
    xmax = -Infinity,
    ymin = Infinity,
    ymax = -Infinity
  for (let i = 0; i < pos.length; i += 3) {
    const x = pos[i],
      y = pos[i + 1],
      z = pos[i + 2] - center
    const ax = c * x - s * y,
      ay = s * x + c * y,
      sy = -ay * v - z * u
    pts[i] = ax
    pts[i + 1] = sy
    pts[i + 2] = -ay * u + z * v
    if (ax < xmin) xmin = ax
    if (ax > xmax) xmax = ax
    if (sy < ymin) ymin = sy
    if (sy > ymax) ymax = sy
  }
  const scale = (thumb ? 0.87 : 0.785) * zoom * Math.min(W / (xmax - xmin), H / (ymax - ymin))
  const ox = W * (0.5 + view.x) - (scale * (xmax + xmin)) / 2,
    oy = H * (0.492 + view.y) - (scale * (ymax + ymin)) / 2
  const base = oy + center * u * scale
  if (ctx && !thumb && view.grid && v > 0) {
    ctx.save()
    const spacing = scale * 10 * Math.pow(2, Math.round(Math.log2(W / (10 * scale * 22))))
    const len = Math.min(
      180,
      Math.ceil(
        (H + Math.abs(base - H / 2)) / (Math.max(v, 0.11) * spacing) +
          (W + Math.abs(ox - W / 2)) / spacing
      )
    )
    const fade = ctx.createLinearGradient(0, 0, 0, H)
    fade.addColorStop(0, '#89909f00')
    fade.addColorStop(0.2, '#89909f0c')
    fade.addColorStop(0.75, '#89909f3d')
    fade.addColorStop(1, '#89909f00')
    ctx.strokeStyle = fade
    for (let major = 0; major <= 1; major++) {
      ctx.lineWidth = (major ? 1.4 : 0.78) * clamp(W / 980, 0.85, 2)
      ctx.beginPath()
      for (let i = -len; i <= len; i++) {
        if (+(i % 5 === 0) !== major) continue
        const a = i * spacing,
          b = len * spacing
        ctx.moveTo(ox + a * c - b * s, base - v * (a * s + b * c))
        ctx.lineTo(ox + a * c + b * s, base - v * (a * s - b * c))
        ctx.moveTo(ox - b * c - a * s, base - v * (-b * s + a * c))
        ctx.lineTo(ox + b * c - a * s, base - v * (b * s + a * c))
      }
      ctx.stroke()
    }
    ctx.restore()
  }
  if (ctx && v > 0) {
    const radius = (xmax - xmin) * scale * 0.64
    ctx.save()
    ctx.translate(ox, base)
    ctx.scale(1, Math.max(0.09, v))
    const shadow = ctx.createRadialGradient(0, 0, 0, 0, 0, radius)
    shadow.addColorStop(0, '#020309ed')
    shadow.addColorStop(0.45, '#040508a6')
    shadow.addColorStop(1, '#04050800')
    ctx.fillStyle = shadow
    ctx.fillRect(-radius, -radius, 2 * radius, 2 * radius)
    ctx.restore()
  }
  const { ns, flat } = normals(mesh)
  const L = clamp(Math.floor(xmin * scale + ox), 0, W),
    T = clamp(Math.floor(ymin * scale + oy), 0, H)
  const width = clamp(Math.ceil(xmax * scale + ox), 0, W) - L,
    height = clamp(Math.ceil(ymax * scale + oy), 0, H) - T
  if (width <= 0 || height <= 0) return
  const rgb = hex.match(/[\da-f]{2}/gi).map((v) => parseInt(v, 16))
  const image = ctx
      ? ctx.getImageData(L, T, width, height)
      : { data: new Uint8ClampedArray(width * height * 4) },
    data = image.data
  const depth = new Float32Array(width * height).fill(-Infinity)
  const light = new Float32Array((pos.length / 3) * 2)
  function shade(x, y, z, j) {
    const nx = x * c - y * s,
      ny = (s * x + c * y) * v + z * u,
      nz = -(s * x + c * y) * u + z * v
    const key = clamp(-0.59 * nx + 0.6 * ny + 0.54 * nz, 0, 1)
    const rim = clamp(0.87 * nx + 0.38 * ny - 0.22 * nz, 0, 1)
    const spec = clamp(-0.365 * nx + 0.36 * ny + 0.862 * nz, 0, 1)
    const ao = 0.75 + 0.25 * clamp(nz * 1.4 + 0.25, 0, 1)
    light[j] = (0.37 + 0.12 * ny + 0.68 * key + 0.41 * rim * rim) * ao
    light[j + 1] = Math.pow(spec, 16) * 40 + Math.pow(rim, 5) * 65 + Math.pow(1 - Math.abs(nz), 4) * 16
  }
  for (let i = 0; i < pts.length; i += 3) {
    pts[i] = pts[i] * scale + ox - L
    pts[i + 1] = pts[i + 1] * scale + oy - T
    shade(ns[i], ns[i + 1], ns[i + 2], (i / 3) * 2)
  }
  const tmp = light.length - 2
  // Rasterize only front faces on closed solids. Imported triangle soups may be two-sided.
  const imported = pos.length === faces.length * 3
  for (let i = 0; i < faces.length; i += 3) {
    const a = faces[i] * 3,
      b = faces[i + 1] * 3,
      d = faces[i + 2] * 3
    const ax = pts[a],
      ay = pts[a + 1],
      bx = pts[b],
      by = pts[b + 1],
      cx = pts[d],
      cy = pts[d + 1]
    const dx = bx - ax,
      dy = by - ay,
      ex = cx - ax,
      ey = cy - ay
    const det = dx * ey - dy * ex
    if ((!imported && det >= 0) || Math.abs(det) < 0.00001) continue
    const l = Math.max(0, Math.ceil(Math.min(ax, bx, cx) - 0.5)),
      r = Math.min(width - 1, Math.floor(Math.max(ax, bx, cx) - 0.5))
    const t = Math.max(0, Math.ceil(Math.min(ay, by, cy) - 0.5)),
      bot = Math.min(height - 1, Math.floor(Math.max(ay, by, cy) - 0.5))
    if (l > r || t > bot) continue
    const inv = 1 / det,
      du = ey * inv,
      dv = -dy * inv,
      az = pts[a + 2],
      dz = pts[b + 2] - az,
      ez = pts[d + 2] - az
    const ia = 2 * faces[i],
      ib = 2 * faces[i + 1],
      ic = 2 * faces[i + 2]
    let la = light[ia],
      lb = light[ib],
      lc = light[ic],
      sa = light[ia + 1],
      sb = light[ib + 1],
      sc = light[ic + 1]
    if (!imported && (!mesh.fluted || Math.abs(flat[i + 2]) > 0.999)) {
      const nx = flat[i],
        ny = flat[i + 1],
        nz = flat[i + 2]
      const ca = nx * ns[a] + ny * ns[a + 1] + nz * ns[a + 2],
        cb = nx * ns[b] + ny * ns[b + 1] + nz * ns[b + 2],
        cc = nx * ns[d] + ny * ns[d + 1] + nz * ns[d + 2]
      if (Math.min(ca, cb, cc) < 0.88) {
        const prev = light[tmp],
          next = light[tmp + 1]
        shade(nx, ny, nz, tmp)
        if (ca < 0.88) {
          la = light[tmp]
          sa = light[tmp + 1]
        }
        if (cb < 0.88) {
          lb = light[tmp]
          sb = light[tmp + 1]
        }
        if (cc < 0.88) {
          lc = light[tmp]
          sc = light[tmp + 1]
        }
        light[tmp] = prev
        light[tmp + 1] = next
      }
    }
    const za = pos[a + 2],
      zb = pos[b + 2] - za,
      zc = pos[d + 2] - za
    for (let y = t; y <= bot; y++) {
      let p = (l + 0.5 - ax) * du - (y + 0.5 - ay) * ex * inv,
        q = (l + 0.5 - ax) * dv + (y + 0.5 - ay) * dx * inv
      for (let x = l, j = y * width + l; x <= r; x++, j++, p += du, q += dv) {
        if (p < -0.00001 || q < -0.00001 || p + q > 1.00001) continue
        const z = az + dz * p + ez * q
        if (z < depth[j]) continue
        depth[j] = z
        const f = 1 - p - q,
          h = za + p * zb + q * zc
        let k = (la * f + lb * p + lc * q) * (0.87 + 0.13 * Math.min(1, (h / size[2]) * 3))
        if (!thumb && z < 0 && h > size[2] * 0.6)
          k *= 0.46 + 0.53 * clamp(1 + z / (size[0] * 0.42), 0, 1)
        let shine = sa * f + sb * p + sc * q
        if (!thumb && !fast)
          shine += (((x * 19 + y * 7 + x * y * 13) % 17) - 8) * 0.38 + Math.sin(h * 17) * 2.2
        if (view.wire && Math.min(p, q, f) < 0.055) {
          k *= 0.22
          shine = 5
        }
        const idx = j * 4
        data[idx] = rgb[0] * k + shine
        data[idx + 1] = rgb[1] * k * (0.67 + 0.33 * k) + shine * 0.94
        data[idx + 2] = rgb[2] * k * (0.73 + 0.27 * k) + shine * 0.84
        data[idx + 3] = 255
      }
    }
  }
  if (!ctx || (imported && !fast && !thumb && (Math.abs(u) < 0.01 || Math.abs(v) < 0.01))) {
    // Contact shadows make recesses and steps legible in orthogonal inspection views.
    for (let i = 0; i < depth.length; i++) {
      if (depth[i] === -Infinity) continue
      const x = i % width
      let shade = 1
      for (let step = 1; step <= 4; step *= 2) {
        if (
          (x >= step && depth[i - step] - depth[i] > step) ||
          (x + step < width && depth[i + step] - depth[i] > step) ||
          depth[i - width * step] - depth[i] > step ||
          depth[i + width * step] - depth[i] > step
        )
          shade *= 0.82
      }
      for (let c = 0; c < 3; c++) data[i * 4 + c] *= shade
    }
  }
  if (ctx) ctx.putImageData(image, L, T)
  else return { data, left: L, top: T, width, height }
}
