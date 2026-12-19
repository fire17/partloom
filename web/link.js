import { generate, stl } from '../shared/geometry.js'
import { interpret } from '../shared/models.js'
export const hosted = location.hostname === '3d.akeyo.io' || document.documentElement.hasAttribute('data-hosted')
export async function standalone(path,body) {
  if(path==='state')return {jobs:[],messages:[],bridge:false,offline:true}
  if(path==='sources')return (await fetch('/sources.json')).json()
  if(path.startsWith('vehicles?')){
    const {vehicles}=await (await fetch('/vehicles.json')).json()
    const query=new URLSearchParams(path.split('?')[1]).get('q').toLowerCase().split(/\s+/)
    const rows=vehicles.filter(v=>query.every(t=>[v.make,v.model,v.year,v.code,v.trim,v.body].join(' ').toLowerCase().includes(t)))
    return {total:vehicles.length,count:rows.length,results:rows.slice(0,50)}
  }
  if(path==='messages'&&!body.get('media')&&!body.get('genie')){
    const draft=interpret(body.get('body')||'')
    if(draft)return {draft}
  }
  if(path==='export')return body instanceof FormData?body.get('file'):new Blob([stl(generate(body.id,body.p))],{type:'model/stl'})
  throw Error('כדי לעבוד עם הסדנה הפרטית צריך לחבר את Genie Link')
}
export const remote=standalone
