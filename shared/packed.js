import { MAX_FACES, stl } from './geometry.js'

// PLM1: triangle and vertex counts (little endian), then 12 byte planes
// of IEEE-754 XYZ coordinates and signed delta varints in triangle order.
// The STL writer reproduces Partloom's header, normals and empty attributes.
const magic = [80, 76, 77, 49]
const header = stl({ pos: [], faces: [] }).subarray(0, 80)
const view = (bytes) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
const check = (valid) => {
  if (!valid) throw Error('Invalid Partloom mesh')
}

export function isPacked(bytes) {
  return bytes instanceof Uint8Array && magic.every((v, i) => bytes[i] === v)
}

// Only for STL written by shared/geometry.js. Never normalize or rescale.
export function packSTL(bytes) {
  check(bytes instanceof Uint8Array && bytes.length >= 84 && header.every((v, i) => bytes[i] === v))
  const src = view(bytes)
  const n = src.getUint32(80, true)
  check(n > 0 && n <= MAX_FACES && bytes.length === 84 + n * 50)
  const slots = new Uint32Array(2 ** Math.ceil(Math.log2(n * 6)))
  const mask = slots.length - 1
  const offsets = new Uint32Array(n * 3)
  const codes = new Uint8Array(n * 9)
  let count = 0,
    prev = 0,
    cursor = 0
  for (let f = 0, p = 96; f < n; f++, p += 50) {
    check(src.getUint16(p + 36, true) === 0)
    for (let k = p; k < p + 36; k += 12) {
      const x = src.getUint32(k, true),
        y = src.getUint32(k + 4, true),
        z = src.getUint32(k + 8, true)
      check(
        (x & 0x7f800000) !== 0x7f800000 &&
          (y & 0x7f800000) !== 0x7f800000 &&
          (z & 0x7f800000) !== 0x7f800000
      )
      const hash = Math.imul(x, 0x8da6b343) ^ Math.imul(y, 0xd8163841) ^ Math.imul(z, 0xcb1ab31f)
      let slot = (hash ^ (hash >>> 16)) & mask
      let id
      // Compare all bits, including signed zero. Limit probing even when many
      // vertices hash to the same slot. Duplicate entries are still lossless.
      for (let attempts = 0; ; attempts++) {
        id = slots[slot] - 1
        if (id < 0 || attempts >= 32) {
          id = count++
          offsets[id] = k
          slots[slot] = id + 1
          break
        }
        const a = offsets[id]
        if (
          src.getUint32(a, true) === x &&
          src.getUint32(a + 4, true) === y &&
          src.getUint32(a + 8, true) === z
        )
          break
        slot = (slot + 1) & mask
      }
      const delta = id - prev
      prev = id
      let code = (delta << 1) ^ (delta >> 31)
      while (code >= 128) {
        codes[cursor++] = 128 | (code & 127)
        code >>>= 7
      }
      codes[cursor++] = code
    }
  }
  const packed = new Uint8Array(12 + count * 12 + cursor)
  packed.set(magic)
  const dv = view(packed)
  dv.setUint32(4, n, true)
  dv.setUint32(8, count, true)
  for (let lane = 0; lane < 12; lane++)
    for (let i = 0, j = 12 + lane * count; i < count; i++) packed[j++] = bytes[offsets[i] + lane]
  packed.set(codes.subarray(0, cursor), 12 + count * 12)
  return packed
}

export function unpackSTL(bytes) {
  check(isPacked(bytes) && bytes.length >= 12)
  const src = view(bytes)
  const n = src.getUint32(4, true),
    count = src.getUint32(8, true)
  check(n > 0 && n <= MAX_FACES && count > 0 && count <= n * 3)
  let cursor = 12 + count * 12
  // Every corner uses 1–3 bytes. Check this before any variable allocation.
  check(bytes.length >= cursor + 3 * n && bytes.length <= cursor + 9 * n)
  const pos = new Float32Array(count * 3)
  const raw = new Uint32Array(pos.buffer)
  const faces = new Uint32Array(n * 3)
  for (let lane = 12, axis = 0; axis < 3; axis++, lane += count * 4) {
    for (let i = 0; i < count; i++) {
      const j = lane + i
      const bits =
        bytes[j] | (bytes[j + count] << 8) | (bytes[j + 2 * count] << 16) | (bytes[j + 3 * count] << 24)
      raw[i * 3 + axis] = bits
      check(Number.isFinite(pos[i * 3 + axis]))
    }
  }
  let prev = 0,
    seen = 0
  for (let i = 0; i < faces.length; i++) {
    let code = 0,
      shift = 0,
      b
    do {
      check(cursor < bytes.length && shift <= 14)
      b = bytes[cursor++]
      code |= (b & 127) << shift
      shift += 7
    } while (b & 128)
    check(shift === 7 || b !== 0)
    prev += (code >>> 1) ^ -(code & 1)
    check(prev >= 0 && prev < count && prev <= seen)
    if (prev === seen) seen++
    faces[i] = prev
  }
  check(cursor === bytes.length && seen === count)
  return stl({ pos, faces })
}
