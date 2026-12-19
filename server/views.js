// Same orthographic rasterizer and triangle soup as an STL opened in the studio.
// Write a small RGB PNG without a browser, GPU or native canvas dependency.
import { crc32, deflateSync } from 'node:zlib'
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
export function views(bytes) {
  const mesh = parseSTL(bytes)
  const width = 384,
    side = width * 2,
    stride = side * 3 + 1
  const raw = Buffer.alloc(stride * side, 35)
  for (let y = 0; y < side; y++) raw[y * stride] = 0
  for (const [i, [yaw, tilt]] of angles.entries()) {
    const tile = render({ width, height: width }, mesh, '#ffc08a', { ...home(), yaw, tilt }, true)
    const x0 = (i % 2) * width + tile.left,
      y0 = (i >> 1) * width + tile.top
    for (let y = 0; y < tile.height; y++) {
      let offset = (y0 + y) * stride + 1 + x0 * 3
      for (let x = 0; x < tile.width; x++, offset += 3) {
        const k = (y * tile.width + x) * 4
        if (tile.data[k + 3]) {
          raw[offset] = tile.data[k]
          raw[offset + 1] = tile.data[k + 1]
          raw[offset + 2] = tile.data[k + 2]
        }
      }
    }
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(side)
  header.writeUInt32BE(side, 4)
  header.set([8, 2], 8)
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw, { level: 3 })),
    chunk('IEND', Buffer.alloc(0)),
  ])
}
