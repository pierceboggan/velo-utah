import {defineConfig} from 'vite'
import {readdirSync, readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {join, relative, sep} from 'node:path'
import {fileURLToPath} from 'node:url'

export default defineConfig({
  plugins:[{
    name:'offline-ride',
    apply:'build',
    enforce:'post',
    generateBundle(_,bundle) {
      const publicDir = fileURLToPath(new URL('./public/',import.meta.url))
      const publicFiles = readdirSync(publicDir,{recursive:true,withFileTypes:true})
        .filter(entry => entry.isFile())
        .map(entry => '/'+relative(publicDir,join(entry.parentPath,entry.name)).split(sep).join('/'))
        .sort()
      const shell = ['/', ...publicFiles], tiles = []
      for (const name of Object.keys(bundle)) {
        if (!name.startsWith('assets/')) continue
        const paths = /\.(lid|bin)$/.test(name) ? tiles : shell
        paths.push('/'+name)
      }
      const source = readFileSync(new URL('./sw.js',import.meta.url),'utf8')
      const manifest = JSON.stringify({shell:shell.sort(),tiles:tiles.sort()})
      const hash = createHash('sha256').update(manifest).update(source).update(bundle['index.html'].source)
      for (const path of publicFiles) hash.update(readFileSync(join(publicDir,path.slice(1))))
      const version = hash.digest('hex')
      this.emitFile({type:'asset',fileName:'sw.js',source:
        `const manifest = ${manifest};\nconst version = ${JSON.stringify(version)};\n${source}`})
    }
  }]
})
