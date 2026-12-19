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
// STL duplicates all three corners of every triangle. Build a compact shading
// index once per mesh using exact positions. A crease gets separate normals on
// its two sides. This changes neither the STL nor the original wireframe.
const shadingMeshes = new WeakMap()
function smoothSTL(mesh) {
  if (shadingMeshes.has(mesh)) return shadingMeshes.get(mesh)
  const { pos: v, faces: f } = mesh
  const bits = new Uint32Array(v.buffer, v.byteOffset, v.length)
  const slots = new Uint32Array(2 ** Math.ceil(Math.log2(2 * f.length)))
  const mask = slots.length - 1
  const positions = new Float32Array(v.length)
  const normals = new Float32Array(v.length)
  const first = new Float32Array(v.length)
  const indices = new Uint32Array(f.length)
  let count = 0
  function corner(i, x, y, z, nx, ny, nz, weight) {
    const k = 3 * f[i]
    const hash =
      Math.imul(x === 0 ? 0 : bits[k], 0x8da6b343) ^
      Math.imul(y === 0 ? 0 : bits[k + 1], 0xd8163841) ^
      Math.imul(z === 0 ? 0 : bits[k + 2], 0xcb1ab31f)
    let slot = (hash ^ (hash >>> 16)) & mask
    // Limit collisions even for adversarial or highly coincident input.
    let j
    for (let probe = 0; ; probe++) {
      const ref = slots[slot]
      if (!ref || probe === 32) {
        indices[i] = count
        j = 3 * count++
        slots[slot] = count
        positions[j] = x
        positions[j + 1] = y
        positions[j + 2] = z
        first[j] = nx
        first[j + 1] = ny
        first[j + 2] = nz
        break
      }
      j = 3 * (ref - 1)
      if (
        positions[j] === x &&
        positions[j + 1] === y &&
        positions[j + 2] === z &&
        first[j] * nx + first[j + 1] * ny + first[j + 2] * nz > 0.8660254
      ) {
        indices[i] = ref - 1
        break
      }
      slot = (slot + 1) & mask
    }
    normals[j] += nx * weight
    normals[j + 1] += ny * weight
    normals[j + 2] += nz * weight
  }
  for (let i = 0; i < f.length; i += 3) {
    const a = f[i] * 3,
      b = f[i + 1] * 3,
      c = f[i + 2] * 3
    const ax = v[a],
      ay = v[a + 1],
      az = v[a + 2],
      bx = v[b],
      by = v[b + 1],
      bz = v[b + 2],
      cx = v[c],
      cy = v[c + 1],
      cz = v[c + 2]
    const dx = bx - ax,
      dy = by - ay,
      dz = bz - az,
      ex = cx - ax,
      ey = cy - ay,
      ez = cz - az
    const x = dy * ez - dz * ey,
      y = dz * ex - dx * ez,
      z = dx * ey - dy * ex
    const area = Math.sqrt(x * x + y * y + z * z)
    const inv = area > 0 ? 1 / area : 0,
      nx = x * inv,
      ny = y * inv,
      nz = z * inv
    // Weight by corner angle. Sliver triangles next to a boolean cut must not
    // bias a curved wall just because there are many of them.
    const dot = dx * ex + dy * ey + dz * ez
    const u = Math.atan2(area, dot),
      w = Math.atan2(area, dx * dx + dy * dy + dz * dz - dot)
    corner(i, ax, ay, az, nx, ny, nz, u)
    corner(i + 1, bx, by, bz, nx, ny, nz, w)
    corner(i + 2, cx, cy, cz, nx, ny, nz, Math.PI - u - w)
  }
  for (let i = 0; i < count * 3; i += 3) {
    const x = normals[i],
      y = normals[i + 1],
      z = normals[i + 2]
    const l = Math.sqrt(x * x + y * y + z * z) || 1
    normals[i] = x / l
    normals[i + 1] = y / l
    normals[i + 2] = z / l
  }
  const out = { pos: positions.slice(0, count * 3), faces: indices, size: mesh.size }
  cache.set(out, { ns: normals.slice(0, count * 3) })
  shadingMeshes.set(mesh, out)
  return out
}

const clamp = (x, a, b) => Math.min(b, Math.max(a, x))
export const home = () => ({ yaw: 0.54, tilt: 0.34, zoom: 1, x: 0, y: 0, grid: true, wire: false })
export function shaded(mesh) {
  const src = mesh.pos.length === mesh.faces.length * 3 ? smoothSTL(mesh) : mesh
  return { pos: src.pos, faces: src.faces, ns: normals(src).ns }
}
export function ground(ctx, W, H, view, { scale, ox, oy }, size, span = size[0], thumb = false) {
  const c = Math.cos(view.yaw),
    s = Math.sin(view.yaw),
    u = Math.cos(view.tilt),
    v = Math.sin(view.tilt),
    center = size[2] / 2
  const base = oy + center * u * scale
  if (ctx && !thumb && view.grid && v > 0 && Math.abs(ox) < W * 10 && Math.abs(base) < H * 10) {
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
  if (ctx && v > 0 && scale * span < W * 12 && !view.cuts?.length) {
    const radius = span * scale * 0.64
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
}
export function render(canvas, mesh, hex, view = home(), thumb = false, fast = false, frame) {
  const ctx = canvas.getContext?.('2d'),
    W = canvas.width,
    H = canvas.height
  if (!W || !H) return
  ctx?.clearRect(0, 0, W, H)
  const imported = mesh.pos.length === mesh.faces.length * 3
  if (imported) mesh = smoothSTL(mesh)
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
  const scale =
    frame?.scale ?? (thumb ? 0.87 : 0.785) * zoom * Math.min(W / (xmax - xmin), H / (ymax - ymin))
  const ox = frame?.ox ?? W * (0.5 + view.x) - (scale * (xmax + xmin)) / 2,
    oy = frame?.oy ?? H * (0.492 + view.y) - (scale * (ymax + ymin)) / 2
  ground(ctx, W, H, view, { scale, ox, oy }, size, xmax - xmin, thumb)
  const planes = view.cuts || []
  const slicing = planes.length > 0
  const flags = slicing ? new Uint8Array(pos.length / 3) : null
  const distances = []
  if (slicing)
    for (let n = 0; n < planes.length; n++) {
      const [a, b, c, d] = planes[n].eq
      const ds = new Float32Array(flags.length)
      for (let i = 0, k = 0; i < pos.length; i += 3, k++) {
        ds[k] = a * pos[i] + b * pos[i + 1] + c * (pos[i + 2] - center) + d
        if (ds[k] > 0) flags[k] |= 1 << n
      }
      distances.push(ds)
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
  // Order-independent radiograph. Every surface contributes, including
  // internal walls and rear faces. Grazing rays brighten the silhouette.
  const density = view.xray ? new Float32Array(width * height) : null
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
    const spec4 = spec * spec * spec * spec,
      rim2 = rim * rim,
      edge2 = (1 - Math.abs(nz)) ** 2
    light[j] = (0.37 + 0.12 * ny + 0.68 * key + 0.41 * rim2) * ao
    light[j + 1] = spec4 * spec4 * spec4 * spec4 * 40 + rim2 * rim2 * rim * 65 + edge2 * edge2 * 16
  }
  for (let i = 0; i < pts.length; i += 3) {
    pts[i] = pts[i] * scale + ox - L
    pts[i + 1] = pts[i + 1] * scale + oy - T
    shade(ns[i], ns[i + 1], ns[i + 2], (i / 3) * 2)
  }
  const tmp = light.length - 2
  // Rasterize only front faces on closed solids. Imported triangle soups may be two-sided.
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
    if (slicing && flags[a / 3] & flags[b / 3] & flags[d / 3]) continue
    const crossing = slicing && flags[a / 3] | flags[b / 3] | flags[d / 3]
    if ((!slicing && !density && !imported && det >= 0) || Math.abs(det) < 0.00001) continue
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
    let weight = 0
    if (density) {
      const nx = (dy * ez - dz * ey) * scale,
        ny = (dz * ex - dx * ez) * scale
      const cos = Math.abs(det) / Math.hypot(nx, ny, det)
      weight = 0.24 + 1.85 * (1 - cos) ** 3
    }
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
    const border = view.wire ? Math.abs(inv) * clamp(W / 1750, 0.47, 1) : 0
    const wa = border * Math.sqrt(ex * ex + ey * ey),
      wb = border * Math.sqrt(dx * dx + dy * dy),
      wc = border * Math.sqrt((ex - dx) ** 2 + (ey - dy) ** 2)
    const za = pos[a + 2],
      zb = pos[b + 2] - za,
      zc = pos[d + 2] - za
    // Boolean cuts generate long slivers. Clip each scan line to its three
    // barycentric half-planes instead of scanning a mostly empty rectangle.
    const clip = r - l > 18 && (r - l) * (bot - t) > 3 * Math.abs(det)
    const df = -du - dv
    for (let y = t; y <= bot; y++) {
      let p = (l + 0.5 - ax) * du - (y + 0.5 - ay) * ex * inv,
        q = (l + 0.5 - ax) * dv + (y + 0.5 - ay) * dx * inv
      let start = l,
        end = r
      if (clip) {
        let left = 0,
          right = r - l
        const px = (-0.000011 - p) / du,
          qx = (-0.000011 - q) / dv,
          fx = (p + q - 1.000011) / df
        if (du > 0) left = Math.max(left, px)
        else if (du < 0) right = Math.min(right, px)
        if (dv > 0) left = Math.max(left, qx)
        else if (dv < 0) right = Math.min(right, qx)
        if (df > 0) left = Math.max(left, fx)
        else if (df < 0) right = Math.min(right, fx)
        if (left > right) continue
        start += Math.ceil(left)
        end = l + Math.floor(right)
        p += du * (start - l)
        q += dv * (start - l)
      }
      pixel: for (let x = start, j = y * width + start; x <= end; x++, j++, p += du, q += dv) {
        if (p < -0.00001 || q < -0.00001 || p + q > 1.00001) continue
        let edge = false
        if (crossing)
          for (let n = 0; n < distances.length; n++) {
            const ds = distances[n]
            const dist = ds[a / 3] * (1 - p - q) + ds[b / 3] * p + ds[d / 3] * q
            if (dist > 0) continue pixel
            if (dist * scale > -1.8) edge = true
          }
        if (density) {
          density[j] += weight + (view.wire && (p < wa || q < wb || 1 - p - q < wc) ? 1.45 : 0)
          continue
        }
        const z = az + dz * p + ez * q
        if (z < depth[j]) continue
        depth[j] = z
        const f = 1 - p - q,
          h = za + p * zb + q * zc
        let k = (la * f + lb * p + lc * q) * (0.87 + 0.13 * Math.min(1, (h / size[2]) * 3))
        if (z < 0)
          k *=
            1 -
            0.28 * clamp((-z / Math.max(size[0], size[1])) * 2, 0, 1) * clamp((h / size[2]) * 2, 0, 1)
        let shine = sa * f + sb * p + sc * q
        if (!thumb && !fast)
          shine += (((x * 19 + y * 7 + x * y * 13) % 17) - 8) * 0.38 + Math.sin(h * 17) * 2.2
        if (view.wire && (p < wa || q < wb || f < wc)) {
          k *= 0.22
          shine = 5
        }
        const idx = j * 4
        if (edge || (slicing && det > 0 && !view.wire)) {
          const t = edge ? 1 : (x + y) % 11 < 2 ? 0.58 : 0.33
          data[idx] = 89 * t
          data[idx + 1] = 240 * t
          data[idx + 2] = 224 * t
          data[idx + 3] = 255
          continue
        }
        data[idx] = rgb[0] * k + shine
        data[idx + 1] = rgb[1] * k * (0.67 + 0.33 * k) + shine * 0.94
        data[idx + 2] = rgb[2] * k * (0.73 + 0.27 * k) + shine * 0.84
        data[idx + 3] = 255
      }
    }
  }
  if (density) {
    const strength = (view.opacity ?? 0.45) * 1.6
    for (let i = 0; i < density.length; i++) {
      const value = density[i]
      if (!value) continue
      const grad = Math.min(
        1,
        Math.abs(value - (i % width ? density[i - 1] : 0)) + Math.abs(value - (density[i - width] || 0))
      )
      const light = 1 - Math.exp(-strength * (value + grad * 1.7))
      const k = i * 4
      data[k] = 49 + 185 * light ** 2
      data[k + 1] = 170 + 84 * light
      data[k + 2] = 215 + 40 * light
      data[k + 3] = 255 * light
    }
  } else if (!fast && imported && !view.wire) {
    // Opposing samples cancel the slope of planar faces. Only a step or a
    // recess casts a contact shadow. This pass is skipped during camera moves.
    // Depth is in mm. Translate the pixel radius to the same scale so a tiny
    // component has the same definition as a large model at the same zoom.
    const thresholdPerPixel = 2.5 / scale
    for (let i = 0; i < depth.length; i++) {
      const z = depth[i]
      if (z === -Infinity) continue
      const x = i % width
      let amount = 0
      for (let step = 1; step <= 9; step *= 3) {
        const dy = width * step
        const threshold = 2 * z + step * thresholdPerPixel
        if (x >= step && x + step < width && depth[i - step] + depth[i + step] > threshold) amount++
        if (i >= dy && i + dy < depth.length && depth[i - dy] + depth[i + dy] > threshold) amount++
      }
      if (!amount) continue
      const shade = 1 - 0.085 * amount
      data[i * 4] *= shade
      data[i * 4 + 1] *= shade
      data[i * 4 + 2] *= shade
    }
  }
  if (ctx) ctx.putImageData(image, L, T)
  else return { data, left: L, top: T, width, height }
}
