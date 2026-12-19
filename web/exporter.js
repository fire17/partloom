import { cadBlob } from '../shared/cad-export.js'
self.onmessage = ({ data }) => {
  try {
    self.postMessage({ file: cadBlob(data.meshes, data.format) })
  } catch (e) {
    self.postMessage({ error: e.message })
  }
}
