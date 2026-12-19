import { parseSTL } from '../shared/geometry.js'
self.onmessage = ({ data }) => {
  try {
    const mesh = parseSTL(new Uint8Array(data))
    self.postMessage(mesh, [mesh.pos.buffer, mesh.faces.buffer])
  } catch (e) {
    self.postMessage({ error: e.message })
  }
}
