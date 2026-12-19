import { generate, stl } from '../shared/geometry.js'
import { defaults, modelById } from '../shared/models.js'
import { writeFileSync } from 'node:fs'
writeFileSync('dist/android/assets/sample.stl', stl(generate('vase', defaults(modelById('vase')))))
