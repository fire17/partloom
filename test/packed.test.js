import test from 'node:test'
import assert from 'node:assert/strict'
import { gzipSync } from 'node:zlib'
import { generate, MAX_FACES, stl } from '../shared/geometry.js'
import { defaults, modelById } from '../shared/models.js'
import { packSTL, unpackSTL, isPacked } from '../shared/packed.js'

const triangle = stl({
  pos: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
  faces: [0, 1, 2],
})

test('Partloom meshes round-trip byte for byte and shrink on the wire', () => {
  for (const id of ['vase', 'gear']) {
    const input = stl(generate(id, defaults(modelById(id))))
    const packed = packSTL(input)
    assert(!isPacked(input))
    assert(isPacked(packed))
    assert(gzipSync(packed, { level: 1 }).length < gzipSync(input, { level: 1 }).length)
    const packet = new Uint8Array(packed.length + 7)
    packet.set(packed, 7)
    assert.deepEqual(unpackSTL(packet.subarray(7)), input)
  }
})

test('signed zeros, repeated corners and long negative deltas are lossless', () => {
  const pos = new Float32Array(3 * 12000)
  for (let i = 0; i < 12000; i++) pos[i * 3] = i
  pos[3] = -0
  const faces = Array.from({ length: 12000 }, (_, i) => i)
  faces.push(0, 11999, 1)
  const input = stl({ pos, faces })
  const frame = new Uint8Array(input.length + 1)
  frame.set(input, 1)
  const packed = packSTL(frame.subarray(1))
  assert.deepEqual(unpackSTL(packed), input)
})

test('decoder rejects forged counts, invalid coordinates, out-of-range references and malformed varints', () => {
  const packed = packSTL(triangle)
  const reject = (bytes) => assert.throws(() => unpackSTL(bytes), /Invalid Partloom mesh/)
  assert(!isPacked(packed.subarray(0, 3)))
  for (let n = 0; n < packed.length; n++) reject(packed.subarray(0, n))
  const alter = (offset, value) => {
    const copy = packed.slice()
    new DataView(copy.buffer).setUint32(offset, value, true)
    reject(copy)
  }
  alter(0, 0)
  alter(4, MAX_FACES + 1)
  alter(4, 0)
  alter(8, 0xffffffff)
  alter(8, 4)
  const inf = packed.slice()
  inf[18] = 128
  inf[21] = 127
  reject(inf)
  const withCodes = (...codes) => new Uint8Array([...packed.subarray(0, -3), ...codes])
  reject(withCodes(1, 2, 2)) // Negative index
  reject(withCodes(0, 2, 4)) // Index exceeds the vertex table
  reject(withCodes(0, 2, 0)) // Unused vertex
  reject(withCodes(0, 2, 128, 128, 128, 0))
  reject(withCodes(0, 2, 130, 0))
  reject(withCodes(0, 2, 2, 0))
})

test('encoder rejects foreign headers, truncated records and STL attributes', () => {
  const bad = triangle.slice()
  bad[0] = 0
  assert.throws(() => packSTL(bad))
  assert.throws(() => packSTL(triangle.subarray(0, -1)))
  const colored = triangle.slice()
  colored[colored.length - 1] = 1
  assert.throws(() => packSTL(colored))
})
