import {mkdtemp,mkdir,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {build,preview} from 'vite'
import {chromium,expect} from '@playwright/test'

await build()
const server = await preview({preview:{host:'127.0.0.1',port:4174,strictPort:true}})
const directory = await mkdtemp(join(tmpdir(),'velo-demo-'))
let browser
try {
  browser = await chromium.launch({
    args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']
  })
  const context = await browser.newContext({
    viewport:{width:960,height:540},
    deviceScaleFactor:1,
    recordVideo:{dir:directory,size:{width:960,height:540}}
  })
  const page = await context.newPage()
  const errors = []
  page.on('pageerror',error => errors.push(error.message))
  const video = page.video()
  const hold = async seconds => {
    // Flush GPU work before holding a scene for the screencast.
    await page.screenshot({timeout:120000})
    await page.waitForTimeout(seconds*1000)
  }
  await page.goto('http://127.0.0.1:4174')
  await expect(page.locator('#grade')).toHaveText(/-?\d+\.\d%/)
  await mkdir('docs',{recursive:true})
  await page.screenshot({path:'docs/demo.png'})
  await hold(1.5)
  await page.locator('#power').fill('350')
  await page.getByRole('button',{name:'Start ride',exact:true}).click()
  await expect(page.locator('#time')).not.toHaveText('00:00')
  await page.waitForTimeout(7000)
  await page.getByRole('button',{name:'Pause',exact:true}).click()
  await hold(2)
  await page.keyboard.press('h')
  await expect(page.locator('body')).toHaveClass('cinema')
  await hold(5)
  await page.keyboard.press('Escape')
  await page.locator('#choose').click()
  await hold(2)
  await page.getByRole('button',{name:/Empire Pass/}).click()
  await expect(page.locator('#name')).toHaveText('Empire Pass')
  await hold(2)
  await page.getByRole('button',{name:'Devices',exact:true}).click()
  await hold(3)
  await page.locator('#settings').getByRole('button',{name:'Close',exact:true}).click()
  await hold(2)
  expect(errors).toEqual([])
  await context.close()
  await video.saveAs('docs/demo.webm')
  console.log('Recorded docs/demo.webm and docs/demo.png')
} finally {
  await browser?.close()
  await new Promise((resolve,reject) => server.httpServer.close(error => error ? reject(error) : resolve()))
  await rm(directory,{recursive:true,force:true})
}
