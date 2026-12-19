import { readFile } from 'node:fs/promises'

const read = async name => JSON.parse(await readFile(new URL(name, import.meta.url), 'utf8'))
const { parts } = await read('./examples.json')
const { sources } = await read('./sources.json')
const byId = new Map(sources.map(source => [source.id, source]))

function normalize(value) {
  return String(value).normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
}

const terms = process.argv.slice(2).flatMap(value => value.split(/\s+/)).map(normalize).filter(Boolean)
const matches = parts.filter(part => {
  const fields = [
    part.nameHe, part.vehicle.make, part.vehicle.model, part.vehicle.generation, ...(part.vehicle.market ?? []),
    part.side, part.originalOeNumber, part.reissueOeNumber, part.supplier?.name, part.supplier?.sku
  ].filter(Boolean).map(normalize)
  return terms.every(term => fields.some(field => field.includes(term)))
})

console.log(JSON.stringify({
  purpose: 'research_only',
  matches: matches.map(part => ({ ...part, sourceUrl: byId.get(part.sourceId).url }))
}, null, 2))
