// Same orthographic rasterizer and triangle soup as an STL opened in the studio.
// Write a small RGB PNG without a browser, GPU or native canvas dependency.
import { crc32, deflateSync, inflateSync } from 'node:zlib'
import { parseSTL } from '../shared/geometry.js'
import { home, render } from '../web/render.js'

function chunk(type, data) {
  const out = Buffer.alloc(12 + data.length)
  out.writeUInt32BE(data.length)
  out.write(type, 4)
  out.set(data, 8)
  out.writeUInt32BE(crc32(out.subarray(4, -4)), out.length - 4)
  return out
}

const angles = [
  [0.54, 0.38],
  [Math.PI + 0.54, 0.32],
  [0, Math.PI / 2],
  [0, 0],
]
function sheet(mesh, cameras) {
  const shots = [
    ...angles,
    ...cameras.map(({ yawDegrees, tiltDegrees, zoom, x, y }) => [
      (yawDegrees * Math.PI) / 180,
      (tiltDegrees * Math.PI) / 180,
      zoom,
      x,
      y,
    ]),
  ]
  return raster(mesh, shots, 384, 2)
}

export function views(bytes, cameras = []) {
  return sheet(parseSTL(bytes), cameras)
}

// The shared mesh lets the rasterizer reuse its indexed shading cache across
// the studio sheet and discovery thumbnail, even for a 250k-face source.
export function sourceViews(bytes, cameras = []) {
  const mesh = parseSTL(bytes)
  return { sheet: sheet(mesh, cameras), thumb: raster(mesh, [angles[0]], 232, 1) }
}

function raster(mesh, shots, width, columns) {
  const side = width * columns,
    height = width * Math.ceil(shots.length / columns),
    stride = side * 3 + 1
  const raw = Buffer.alloc(stride * height, 35)
  for (let y = 0; y < height; y++) raw[y * stride] = 0
  for (const [i, [yaw, tilt, zoom = 1, x = 0, y = 0]] of shots.entries()) {
    const tile = render(
      { width, height: width },
      mesh,
      i < 4 ? '#ffc08a' : '#cbd4df',
      { ...home(), yaw, tilt, zoom, x: -x * zoom, y: -y * zoom },
      true
    )
    if (!tile) continue
    const x0 = (i % columns) * width + tile.left,
      y0 = Math.floor(i / columns) * width + tile.top
    for (let y = 0; y < tile.height; y++) {
      let offset = (y0 + y) * stride + 1 + x0 * 3
      for (let x = 0; x < tile.width; x++, offset += 3) {
        if (
          i >= 4 &&
          (x + tile.left < 2 ||
            x + tile.left >= width - 2 ||
            y + tile.top < 2 ||
            y + tile.top >= width - 2)
        )
          continue
        const k = (y * tile.width + x) * 4
        if (tile.data[k + 3]) {
          raw[offset] = tile.data[k]
          raw[offset + 1] = tile.data[k + 1]
          raw[offset + 2] = tile.data[k + 2]
        }
      }
    }
  }
  return encode(raw, side, height)
}

// Only the local renderer writes the fixed, unfiltered RGB review sheets.
// Downsample the first camera without sending a six-view sheet to every phone.
export function sheetCover(data) {
  const png = Buffer.from(data)
  const w = png.readUInt32BE(16),
    h = png.readUInt32BE(20)
  if (w !== 768 || ![768, 1152].includes(h) || png.toString('ascii', 37, 41) !== 'IDAT')
    throw Error('Unknown sheet')
  const stride = w * 3 + 1
  const rgb = inflateSync(png.subarray(41, 41 + png.readUInt32BE(33)), { maxOutputLength: stride * h })
  const out = Buffer.alloc(192 * (192 * 3 + 1))
  for (let y = 0; y < 192; y++)
    for (let x = 0; x < 192; x++) {
      let p = 2 * y * stride + 1 + x * 6
      let q = y * 577 + 1 + x * 3
      for (let k = 0; k < 3; k++, q++, p++)
        out[q] = (rgb[p] + rgb[p + 3] + rgb[p + stride] + rgb[p + stride + 3] + 2) >> 2
    }
  return encode(out, 192, 192)
}
function encode(raw, side, height) {
  const header = Buffer.alloc(13)
  header.writeUInt32BE(side)
  header.writeUInt32BE(height, 4)
  header.set([8, 2], 8)
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw, { level: 3 })),
    chunk('IEND', Buffer.alloc(0)),
  ])
}
