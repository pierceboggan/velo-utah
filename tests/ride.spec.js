import {test as base,expect} from '@playwright/test'

const test = base.extend({
  page:async ({page},use) => {
    const errors = []
    page.on('pageerror',error => errors.push(error.message))
    await use(page)
    expect(errors).toEqual([])
  }
})

test.beforeEach(async ({page}) => {
  await page.goto('/')
  await expect(page.locator('#grade')).toHaveText(/-?\d+\.\d%/)
  await expect(page.locator('#notice')).toBeHidden()
})

test('manual ride advances, pauses, and resumes with keyboard controls', async ({page}) => {
  await page.locator('#power').fill('400')
  await expect(page.locator('#watts')).toHaveText('400')
  await page.getByRole('button',{name:'Start ride',exact:true}).click()
  await expect(page.locator('#speed')).not.toHaveText('0.0')
  await expect(page.locator('#progress')).not.toHaveAttribute('d','M0,0v48')
  await page.keyboard.press('h')
  await expect(page.locator('body')).toHaveClass('cinema')
  await page.keyboard.press('Space')
  await expect(page.getByRole('button',{name:'Resume',exact:true})).toBeVisible()
  await expect(page.locator('body')).not.toHaveClass('cinema')
  const time = await page.locator('#time').textContent()
  await page.waitForTimeout(1200)
  await expect(page.locator('#time')).toHaveText(time)
  await page.getByRole('button',{name:'Resume',exact:true}).click()
  await expect(page.locator('#time')).not.toHaveText(time)
  await page.keyboard.press('h')
  await page.keyboard.press('Escape')
  await expect(page.locator('body')).not.toHaveClass('cinema')
})

test('route selection resets the ride and updates the route map', async ({page}) => {
  await page.getByRole('button',{name:'Start ride',exact:true}).click()
  await expect(page.locator('#time')).not.toHaveText('00:00')
  const original = await page.locator('#line').getAttribute('d')
  await page.locator('#choose').click()
  page.once('dialog',dialog => dialog.accept())
  await page.getByRole('button',{name:/Kamas Loop/}).click()
  await expect(page.locator('#name')).toHaveText('Kamas Loop')
  await expect(page.locator('#scene')).toHaveAttribute('data-scenery','authored')
  await expect(page.locator('#time')).toHaveText('00:00')
  await expect(page.locator('#distance')).toHaveText('0.00')
  await expect(page.locator('#remaining')).toHaveText('34.02')
  await expect(page.locator('#remainingLabel')).toHaveText('Route distance left')
  await expect(page.locator('#gainRemainingLabel')).toHaveText('Route gain left')
  await expect(page.locator('#routePreview')).toContainText('Route total: 34.02 mi')
  await expect(page.locator('#line')).not.toHaveAttribute('d',original)
  await expect(page.getByRole('button',{name:'Start ride',exact:true})).toBeVisible()
})

test('imported ride recovers paused and can be ended or discarded', async ({page}) => {
  await page.locator('#choose').click()
  await page.locator('#file').setInputFiles({
    name:'Recovery.gpx',mimeType:'application/gpx+xml',
    buffer:Buffer.from('<gpx><trk><trkseg><trkpt lat="40.6" lon="-111.5"><ele>2000</ele></trkpt><trkpt lat="40.61" lon="-111.5"><ele>2050</ele></trkpt></trkseg></trk></gpx>')
  })
  await page.locator('#ride').click()
  await expect(page.locator('#time')).not.toHaveText('00:00')
  await page.locator('#ride').click()
  const progress = await page.locator('#progress').getAttribute('d')
  const time = await page.locator('#time').textContent()
  await page.reload()
  await expect(page.locator('#name')).toHaveText('Recovery')
  await expect(page.locator('#remainingLabel')).toHaveText('Route distance left')
  await expect(page.locator('#gainRemainingLabel')).toHaveText('Route gain left')
  await expect(page.locator('#ride')).toHaveText('Resume')
  await expect(page.locator('#time')).toHaveText(time)
  await expect(page.locator('#progress')).toHaveAttribute('d',progress)
  await page.waitForTimeout(1100)
  await expect(page.locator('#time')).toHaveText(time)
  await page.locator('#ride').click()
  await expect(page.locator('#time')).not.toHaveText(time)
  page.once('dialog',dialog => dialog.accept())
  await page.locator('#endRide').click()
  await expect(page.locator('#downloadRide')).toBeVisible()
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.locator('#downloadRide').click()
  ])
  expect(download.suggestedFilename()).toBe('Recovery.fit')
  const file = await download.createReadStream()
  const chunks = []
  for await (const chunk of file) chunks.push(chunk)
  expect(Buffer.concat(chunks).subarray(8,12).toString()).toBe('.FIT')
  await page.reload()
  await expect(page.locator('#downloadRide')).toBeVisible()
  await page.locator('#ride').click()
  page.once('dialog',dialog => dialog.accept())
  await page.locator('#discardRide').click()
  await page.reload()
  await expect(page.locator('#ride')).toHaveText('Start ride')
})

test('GPX import accepts elevations and reports invalid tracks without losing the route', async ({page}) => {
  await page.locator('#choose').click()
  const upload = content => page.locator('#file').setInputFiles({
    name:'Test climb.gpx',mimeType:'application/gpx+xml',buffer:Buffer.from(content)
  })
  await upload('<gpx><trk><trkseg><trkpt lat="40.6" lon="-111.5"/></trkseg></trk></gpx>')
  await expect(page.locator('#fileError')).toContainText('elevation')
  await expect(page.locator('#name')).toHaveText('Guardsman Pass')
  await upload('<gpx><trk><trkseg><trkpt lat="40.6" lon="-111.5"><ele>2000</ele></trkpt><trkpt lat="40.61" lon="-111.5"><ele>2050</ele></trkpt></trkseg></trk></gpx>')
  await expect(page.locator('#routes')).not.toBeVisible()
  await expect(page.locator('#name')).toHaveText('Test climb')
  await expect(page.locator('#source')).toHaveText('GPX track')
  await expect(page.locator('#grade')).toHaveText('4.5%')
  await expect(page.locator('#remaining')).toHaveText('0.69')
  await expect(page.locator('#remainingLabel')).toHaveText('Route distance left')
  await expect(page.locator('#gainRemainingLabel')).toHaveText('Route gain left')
  await expect(page.locator('#routePreview')).toHaveText('Route total: 0.69 mi, 164 ft gain. Steepest 100 m: 4.5%.')
  await expect(page.locator('#gainRemaining')).toHaveText('164')
})

test('pass previews and summit progress are available before riding and reset on selection', async ({page}) => {
  test.setTimeout(240000)
  await expect(page.locator('#routePreview')).toHaveText(/Route total: 7.23 mi, [\d,]+ ft gain\. Steepest 100 m: \d+\.\d%\./)
  await expect(page.locator('#remainingLabel')).toHaveText('To summit')
  await expect(page.locator('#gainRemainingLabel')).toHaveText('Gain to summit')
  const gain = await page.locator('#gainRemaining').textContent()
  await page.locator('#power').fill('600')
  await page.getByRole('button',{name:'Start ride',exact:true}).click()
  await expect(page.locator('#gainRemaining')).not.toHaveText(gain)
  await page.getByRole('button',{name:'Pause',exact:true}).click()
  await page.reload()
  await expect(page.locator('#ride')).toHaveText('Resume')
  await expect(page.locator('#remainingLabel')).toHaveText('To summit')
  await expect(page.locator('#gainRemainingLabel')).toHaveText('Gain to summit')
  await page.locator('#choose').click()
  page.once('dialog',dialog => dialog.accept())
  const empire = page.getByRole('button',{name:/Empire Pass/})
  await expect(empire).toContainText(/Route total: 4.64 mi, [\d,]+ ft gain\. Steepest 100 m: \d+\.\d%\./)
  await empire.click()
  await expect(page.locator('#remaining')).toHaveText('4.64')
  await expect(page.locator('#gain')).toHaveText('0')
  await expect(page.locator('#gainRemainingLabel')).toHaveText('Gain to summit')
  await page.locator('#choose').click()
  await page.getByRole('button',{name:/Kamas Loop/}).click()
  await expect(page.locator('#remainingLabel')).toHaveText('Route distance left')
  await expect(page.locator('#gainRemainingLabel')).toHaveText('Route gain left')
  await expect(page.locator('#remaining')).toHaveText('34.02')
})

test('climb previews and remaining values survive an offline reload', async ({page,context}) => {
  test.setTimeout(240000)
  await page.evaluate(async () => { await navigator.serviceWorker.ready })
  await context.setOffline(true)
  await page.reload()
  await expect(page.locator('#grade')).toHaveText(/-?\d+\.\d%/)
  for (const name of ['Empire Pass','Kamas Loop','Guardsman Pass']) {
    await page.locator('#choose').click()
    await expect(page.getByRole('button',{name:new RegExp(name)})).toContainText('Steepest 100 m:')
    await page.getByRole('button',{name:new RegExp(name)}).click()
    await expect(page.locator('#routePreview')).toContainText('Steepest 100 m:')
    await expect(page.locator('#remainingLabel')).toHaveText(name === 'Kamas Loop' ? 'Route distance left' : 'To summit')
    await expect(page.locator('#gainRemaining')).toHaveText(/[\d,]+/)
  }
})

test('GPX outside the scenery region uses the procedural view', async ({page}) => {
  await expect(page.locator('#scene')).toHaveAttribute('data-scenery','authored')
  await page.locator('#choose').click()
  await page.locator('#file').setInputFiles({
    name:'Out of region.gpx',mimeType:'application/gpx+xml',
    buffer:Buffer.from('<gpx><trk><trkseg><trkpt lat="37" lon="-105"><ele>2000</ele></trkpt><trkpt lat="37.01" lon="-105"><ele>2005</ele></trkpt></trkseg></trk></gpx>')
  })
  await expect(page.locator('#scene')).toHaveAttribute('data-scenery','procedural')
})

test('GPX parser rejects malformed, segmented, and out-of-range routes', async ({page}) => {
  await page.locator('#choose').click()
  for (const [xml,message] of [
    ['<gpx>','Choose a valid GPX with one continuous track.'],
    ['<gpx><trk><trkseg/><trkseg/></trk></gpx>','Choose a valid GPX with one continuous track.'],
    ['<gpx/>','No route points found.'],
    ['<gpx><rte><rtept lat="91" lon="0"><ele>100</ele></rtept></rte></gpx>',
      'Every GPS point needs coordinates and elevation in meters.']
  ]) {
    await page.locator('#file').setInputFiles({
      name:'invalid.gpx',mimeType:'application/gpx+xml',buffer:Buffer.from(xml)
    })
    await expect(page.locator('#fileError')).toHaveText(message)
    await expect(page.locator('#name')).toHaveText('Guardsman Pass')
  }
})

test('invalid rider weight blocks starting a ride', async ({page}) => {
  await page.getByRole('button',{name:'Devices',exact:true}).click()
  await page.getByRole('spinbutton',{name:'Rider weight (kg)'}).fill('10')
  await page.getByRole('button',{name:'Close',exact:true}).first().click()
  await page.getByRole('button',{name:'Start ride',exact:true}).click()
  await expect(page.locator('#settings')).toBeVisible()
  await expect(page.locator('#kg')).toBeFocused()
  await expect(page.locator('#time')).toHaveText('00:00')
})

test('pace partner is opt-in on both climbs and pauses with the rider', async ({page}) => {
  test.setTimeout(180000)
  page.on('dialog',dialog => dialog.accept())
  for (const route of ['Guardsman Pass','Empire Pass']) {
    await page.locator('#choose').click()
    await page.locator('#list').getByRole('button',{name:new RegExp(route)}).click()
    await expect(page.locator('#paceGap')).toBeHidden()
    await page.locator('#devices').click()
    await page.getByLabel('Pace partner').check()
    await page.getByLabel('Target (W/kg)').fill('3')
    await expect(page.getByLabel('Past ride')).toBeDisabled()
    await page.getByRole('button',{name:'Close',exact:true}).first().click()
    await page.getByRole('button',{name:'Start ride',exact:true}).click()
    await expect(page.locator('#paceGap')).toContainText('Pace partner:')
    await page.waitForTimeout(1000)
    await page.getByRole('button',{name:'Pause',exact:true}).click()
    const gap = await page.locator('#paceGap').textContent()
    await page.waitForTimeout(500)
    await expect(page.locator('#paceGap')).toHaveText(gap)
  }
})

test('installed assets and all bundled routes work after an offline reload', async ({page,context}) => {
  test.setTimeout(240000)
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready
  })
  await context.setOffline(true)
  await page.reload()
  await expect(page.locator('#grade')).toHaveText(/-?\d+\.\d%/)
  await expect(page.locator('#scene')).toHaveAttribute('data-scenery','authored')
  for (const name of ['Empire Pass','Kamas Loop','Guardsman Pass']) {
    await page.locator('#choose').click()
    await page.getByRole('button',{name:new RegExp(name)}).click()
    await expect(page.locator('#name')).toHaveText(name)
    await expect(page.locator('#grade')).toHaveText(/-?\d+\.\d%/)
  }
  await page.getByRole('button',{name:'Start ride',exact:true}).click()
  await expect(page.locator('#time')).not.toHaveText('00:00')
  await expect(page.locator('#notice')).toBeHidden()
})
