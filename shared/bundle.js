// An assembly must preserve each part's origin, vertex order and face indices.
// STL import re-centres the parts, so send the exact typed arrays together.
export function bundle(data) {
  const type = Array.isArray(data) ? 1 : data.parts ? 2 : 0
  const meshes = type === 1 ? data : type === 2 ? [...data.parts, data.printMesh] : [data]
  const chunks = [new Uint32Array([0x314d4c50, type, meshes.length])]
  for (const { pos, faces, size } of meshes) {
    chunks.push(
      new Uint32Array([pos.length, faces.length]),
      new Float64Array(size),
      pos instanceof Float32Array ? pos : new Float32Array(pos),
      faces instanceof Uint32Array ? faces : new Uint32Array(faces)
    )
  }
  return new Blob(chunks)
}
export function unbundle(buffer) {
  const fail = () => {
    throw Error('Invalid geometry')
  }
  const dv = new DataView(buffer)
  let offset = 0
  const word = () => dv.getUint32((offset += 4) - 4, true)
  if (word() !== 0x314d4c50) fail()
  const type = word(),
    count = word()
  if (type > 2 || !count || count > 256 || (!type && count !== 1) || (type === 2 && count < 2)) fail()
  const meshes = []
  for (let i = 0; i < count; i++) {
    const p = word(),
      f = word()
    if (!p || !f || p % 3 || f % 3 || offset + 24 + 4 * (p + f) > buffer.byteLength) fail()
    const size = [0, 8, 16].map((j) => dv.getFloat64(offset + j, true))
    offset += 24
    const pos = new Float32Array(buffer, offset, p)
    offset += 4 * p
    const faces = new Uint32Array(buffer, offset, f)
    offset += 4 * f
    if (!size.every((x) => Number.isFinite(x) && x >= 0 && x < 1e7)) fail()
    for (let j = 0; j < p; j++) if (!(Math.abs(pos[j]) < 1e7)) fail()
    for (let j = 0; j < f; j++) if (faces[j] >= p / 3) fail()
    meshes.push({ pos, faces, size })
  }
  if (offset !== buffer.byteLength) fail()
  if (type === 2) return { printMesh: meshes.pop(), parts: meshes }
  return type ? meshes : meshes[0]
}
