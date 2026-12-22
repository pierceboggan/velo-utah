import {test,expect} from '@playwright/test'
import {routes} from '../ride.js'
import {routeKeyForPoints} from '../route-identity.js'
import {seasonKey,seasons,weatherKey} from '../seasons.js'

test.use({deviceScaleFactor:process.env.CAPTURE_SEASONS ? 1 : .5,serviceWorkers:'block',video:'off'})

test('switches every season at a paused Guardsman overlook and restores the choice', async ({page},info) => {
  test.setTimeout(240000)
  const {name,points} = routes[0]
  const errors = []
  page.on('pageerror',error => errors.push(error.message))
  page.on('console',message => {
    if (message.type()==='error') errors.push(message.text())
  })
  await page.addInitScript(({name,points,routeKey}) => {
    // Seed once; the app migrates and removes the legacy ride key on load.
    if (localStorage.getItem('velo-utah:test-seeded')) return
    localStorage.setItem('velo-utah:test-seeded','true')
    localStorage.setItem('velo-utah:quality','medium')
    localStorage.setItem('velo-utah:lighting','midday')
    localStorage.setItem('velo-utah:ride-recording:v1',JSON.stringify({
      checkpoint:{routeKey,routeName:name,points,imported:false,startedAt:1700000000000,
        samples:[{elapsedSeconds:1800,distanceMeters:9500,timestamp:1700001800000}],events:[]},
      latest:null,traces:[]
    }))
  },{name,points,routeKey:routeKeyForPoints(points)})
  await page.goto('/')
  const scene = page.locator('#scene')
  const settings = page.locator('#settings')
  const open = () => page.getByRole('button',{name:'Devices',exact:true}).click()
  const close = () => settings.getByRole('button',{name:'Close',exact:true}).click()
  const season = page.getByLabel('Season',{exact:true})
  const weather = page.getByLabel('Seasonal weather')
  await expect(page.locator('#name')).toHaveText('Guardsman Pass')
  await expect(scene).toHaveAttribute('data-scenery','authored',{timeout:120000})
  await open()
  await expect(season).toHaveValue('auto')
  await weather.check()
  await close()
  const progress = await page.locator('#progress').getAttribute('d')
  for (const {name} of seasons) {
    await open()
    await season.selectOption(name)
    await close()
    await expect(scene).toHaveAttribute('data-season',name)
    await expect(scene).toHaveAttribute('data-scenery','authored')
    await expect(page.locator('#progress')).toHaveAttribute('d',progress)
    if (process.env.CAPTURE_SEASONS) {
      await page.keyboard.press('h')
      await expect(page.locator('body')).toHaveClass('cinema')
      await page.screenshot({path:info.outputPath(`${name}.png`),style:'#notice { display:none }'})
      await page.keyboard.press('Escape')
    }
  }
  await page.reload()
  await expect(scene).toHaveAttribute('data-season','winter')
  await open()
  await expect(season).toHaveValue('winter')
  await expect(weather).toBeChecked()
  expect(await page.evaluate(({seasonKey,weatherKey}) =>
    [localStorage.getItem(seasonKey),localStorage.getItem(weatherKey)],{seasonKey,weatherKey})).toEqual(['winter','true'])
  expect(errors).toEqual([])
})
