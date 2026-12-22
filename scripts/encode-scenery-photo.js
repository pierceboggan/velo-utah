import {execFile} from 'node:child_process'
import {mkdtemp,readFile,rm,rmdir,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {promisify} from 'node:util'

const run = promisify(execFile)

export async function encodeSceneryPhoto(jpeg) {
  if (jpeg.length<2 || jpeg.readUInt16BE(0)!==0xffd8) throw Error('Expected a NAIP JPEG')
  const dir = await mkdtemp(join(tmpdir(),'velo-scenery-'))
  const input = join(dir,'photo.jpg'), output = join(dir,'photo.ktx2')
  try {
    await writeFile(input,jpeg)
    // Match the tile UV origin and precompute the full, sRGB-filtered mip chain.
    await run('basisu',['-ktx2','-q','255','-mipmap','-y_flip','-no_multithreading',
      '-file',input,'-output_file',output],{windowsHide:true})
    return await readFile(output)
  } finally {
    await Promise.all([rm(input,{force:true}),rm(output,{force:true})])
    await rmdir(dir)
  }
}
