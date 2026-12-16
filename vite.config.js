import {defineConfig} from 'vite'
import {readFileSync} from 'node:fs'

export default defineConfig({
  plugins:[{
    name:'offline-ride',
    apply:'build',
    enforce:'post',
    generateBundle(_,bundle) {
      const files = ['/', '/mark.svg', '/manifest.webmanifest',
        ...Object.keys(bundle).filter(name => name.startsWith('assets/')).map(name => '/'+name)]
      const source = readFileSync(new URL('./sw.js',import.meta.url),'utf8')
      this.emitFile({type:'asset',fileName:'sw.js',source:`const files = ${JSON.stringify(files)};\n${source}`})
    }
  }]
})
