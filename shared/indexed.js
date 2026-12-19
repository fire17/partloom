// Index coincident Float32 corners in-place. Merging a full triangle soup
// with Mesh.merge() can triple peak memory, and snap nearby distinct edges.
// Equality is exact, including the +0 / -0 equivalence.
export function indexCorners({ pos, faces, size }) {
  const bits = new Uint32Array(pos.buffer, pos.byteOffset, pos.length)
  const slots = new Uint32Array(2 ** Math.ceil(Math.log2(faces.length * 2)))
  const mask = slots.length - 1
  let count = 0
  for (let corner = 0; corner < faces.length; corner++) {
    const i = corner * 3
    const x = pos[i] === 0 ? 0 : bits[i]
    const y = pos[i + 1] === 0 ? 0 : bits[i + 1]
    const z = pos[i + 2] === 0 ? 0 : bits[i + 2]
    const hash = Math.imul(x, 0x8da6b343) ^ Math.imul(y, 0xd8163841) ^ Math.imul(z, 0xcb1ab31f)
    let slot = (hash ^ (hash >>> 16)) & mask
    for (let attempt = 0; ; attempt++) {
      const id = slots[slot] - 1
      if (id < 0) {
        faces[corner] = count
        pos[count * 3] = pos[i]
        pos[count * 3 + 1] = pos[i + 1]
        pos[count * 3 + 2] = pos[i + 2]
        slots[slot] = ++count
        break
      }
      const q = 3 * id
      if (pos[i] === pos[q] && pos[i + 1] === pos[q + 1] && pos[i + 2] === pos[q + 2]) {
        faces[corner] = id
        break
      }
      if (attempt >= 128) throw Error('סידור הקודקודים בקובץ STL מורכב מדי')
      slot = (slot + 1) & mask
    }
  }
  return { pos: pos.subarray(0, count * 3), faces, size }
}

// Re-index a private copy of an STL soup, preserving shared source buffers.
export function indexed(mesh) {
  const { pos, faces, size } = mesh
  if (pos.length === faces.length * 3 && faces.every((v, i) => v === i))
    return indexCorners({ pos: pos.slice(), faces: faces.slice(), size })
  return mesh
}
