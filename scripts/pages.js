import { readFileSync, copyFileSync, writeFileSync } from 'node:fs'
for (const file of ['index.html','style.css','main.js','importer.js','icon.svg','app.webmanifest','hebrew.woff2','latin.woff2']) copyFileSync('dist/'+file,'docs/'+file)
for(const name of ['Heebo','Lucide'])copyFileSync('licenses/'+name+'.txt','docs/'+name+'.txt')
const read=path=>JSON.parse(readFileSync('research/'+path+'.json'))
writeFileSync('docs/sources.json',JSON.stringify({models:read('models/sources'),examples:read('models/examples'),parts:read('parts/sources'),references:read('parts/examples')}))
copyFileSync('research/vehicles/sample.json','docs/vehicles.json')
