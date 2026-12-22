import {test as base,expect} from '@playwright/test'

const test = base.extend({
  page:async ({page},use) => {
    const errors = []
    page.on('pageerror',error => errors.push(error.message))
    await page.addInitScript(() => {
      const buffers = new Map(), bound = new Map(), arrays = new WeakMap(), cells = new Set()
      const gl = WebGL2RenderingContext.prototype
      const create = gl.createBuffer, remove = gl.deleteBuffer, bind = gl.bindBuffer, data = gl.bufferData
      gl.createBuffer = function() {
        const buffer = create.call(this)
        if (buffer) buffers.set(buffer,0)
        return buffer
      }
      gl.deleteBuffer = function(buffer) { buffers.delete(buffer); return remove.call(this,buffer) }
      gl.bindBuffer = function(target,buffer) { bound.set(target,buffer); return bind.call(this,target,buffer) }
      gl.bufferData = function(target,source,...args) {
        const buffer = bound.get(target)
        if (buffer) {
          buffers.set(buffer,typeof source==='number' ? source : source?.byteLength ?? 0)
          if (ArrayBuffer.isView(source)) arrays.set(source,buffer)
        }
        return data.call(this,target,source,...args)
      }
      window.__gpu = live => {
        const current = new Set(live.map(array => arrays.get(array)).filter(Boolean))
        for (const buffer of current) cells.add(buffer)
        return {buffers:buffers.size,bytes:[...buffers.values()].reduce((a,b) => a+b,0),
          cellReplacements:cells.size-current.size,
          orphanCells:[...cells].filter(buffer => buffers.has(buffer) && !current.has(buffer)).length}
      }
      document.addEventListener('webglcontextlost',() => { throw Error('WebGL context lost') },true)
    })
    await use(page)
    expect(errors).toEqual([])
  }
})

test.beforeEach(async ({page},info) => {
  if (/trainer|disconnect/.test(info.title)) await installTrainer(page)
  await page.goto('/?test=1')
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

async function installTrainer(page) {
  await page.addInitScript(() => {
    const sensor = new EventTarget()
    sensor.startNotifications = async () => sensor
    const point = new EventTarget()
    point.startNotifications = async () => point
    const writes = []
    point.writeValueWithResponse = async bytes => {
      writes.push(Array.from(bytes))
      point.value = new DataView(new Uint8Array([0x80,bytes[0],1]).buffer)
      point.dispatchEvent(new Event('characteristicvaluechanged'))
    }
    const device = new EventTarget()
    device.name = 'Simulated FTMS'
    device.gatt = {
      connect:async () => ({
        getPrimaryService:async () => ({
          getCharacteristic:async id => id === 0x2ad2 ? sensor : point
        })
      }),
      disconnect:() => device.dispatchEvent(new Event('gattserverdisconnected'))
    }
    Object.defineProperty(navigator,'bluetooth',{value:{requestDevice:async () => device}})
    let timer
    window.trainer = {
      power:watts => {
        const bytes = new Uint8Array(6)
        const view = new DataView(bytes.buffer)
        view.setUint16(0,64,true)
        view.setInt16(4,watts,true)
        sensor.value = view
        sensor.dispatchEvent(new Event('characteristicvaluechanged'))
      },
      cadence:() => {
        sensor.value = new DataView(new Uint8Array([4,0,0,0,120,0]).buffer)
        sensor.dispatchEvent(new Event('characteristicvaluechanged'))
      },
      stream:watts => {
        clearInterval(timer)
        window.trainer.power(watts)
        timer = setInterval(() => window.trainer.power(watts),250)
      },
      stop:() => clearInterval(timer),
      disconnect:() => {
        clearInterval(timer)
        device.gatt.disconnect()
      },
      writes
    }
  })
}

async function simulatedTrainer(page) {
  await page.locator('#devices').click()
  await page.locator('#trainer').click()
  await expect(page.locator('#trainer')).toHaveText('Disconnect')
}

test('trainer start waits for power and accepts zero watts without auto-starting', async ({page}) => {
  await simulatedTrainer(page)
  await page.getByRole('button',{name:'Close',exact:true}).first().click()
  await page.locator('#ride').click()
  await expect(page.locator('#ride')).toHaveText('Start ride')
  await expect(page.locator('#notice')).toContainText('Waiting for trainer power')
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('velo-utah:ride-recording:v1') || '{"checkpoint":null}').checkpoint)).toBeNull()
  await page.evaluate(() => window.trainer.cadence())
  await page.locator('#ride').click()
  await expect(page.locator('#ride')).toHaveText('Start ride')
  await page.evaluate(() => window.trainer.stream(0))
  await expect(page.locator('#notice')).toContainText('Trainer power ready')
  await expect(page.locator('#ride')).toHaveText('Start ride')
  await page.locator('#ride').click()
  await expect(page.locator('#ride')).toHaveText('Pause')
  await expect(page.locator('#watts')).toHaveText('0')
  await expect(page.locator('#time')).not.toHaveText('00:00')
})

test('stale trainer power pauses to flat and requires fresh power and explicit resume', async ({page}) => {
  await simulatedTrainer(page)
  await page.locator('#control').check()
  await page.getByRole('button',{name:'Close',exact:true}).first().click()
  await page.evaluate(() => window.trainer.stream(400))
  await page.locator('#ride').click()
  await expect(page.locator('#progress')).not.toHaveAttribute('d','M0,0v48')
  await page.evaluate(() => window.trainer.stop())
  await expect(page.locator('#ride')).toHaveText('Resume')
  await expect(page.locator('#notice')).toContainText('Waiting for trainer power')
  const progress = await page.locator('#progress').getAttribute('d')
  const time = await page.locator('#time').textContent()
  const checkpoint = () => page.evaluate(() => JSON.parse(localStorage.getItem('velo-utah:ride-recording:v1')).checkpoint)
  const paused = await checkpoint()
  expect(paused.events.map(event => event.type)).toEqual(['start','stop'])
  await expect.poll(() => page.evaluate(() => window.trainer.writes.at(-1))).toEqual([17,0,0,0,0,40,51])
  await page.locator('#ride').click()
  await expect(page.locator('#ride')).toHaveText('Resume')
  await expect(page.locator('#progress')).toHaveAttribute('d',progress)
  expect(await checkpoint()).toEqual(paused)
  await page.evaluate(() => window.trainer.stream(0))
  await expect(page.locator('#notice')).toContainText('Trainer power ready')
  await expect(page.locator('#time')).toHaveText(time)
  await expect(page.locator('#progress')).toHaveAttribute('d',progress)
  await expect(page.locator('#ride')).toHaveText('Resume')
  await page.locator('#ride').click()
  await expect(page.locator('#ride')).toHaveText('Pause')
  expect((await checkpoint()).events.map(event => event.type)).toEqual(['start','stop','start'])
})

test('disconnect keeps trainer mode until reconnect or explicit manual selection', async ({page}) => {
  await simulatedTrainer(page)
  await page.getByRole('button',{name:'Close',exact:true}).first().click()
  await page.evaluate(() => window.trainer.stream(400))
  await page.locator('#ride').click()
  await expect(page.locator('#progress')).not.toHaveAttribute('d','M0,0v48')
  await page.evaluate(() => window.trainer.disconnect())
  await expect(page.locator('#ride')).toHaveText('Resume')
  const progress = await page.locator('#progress').getAttribute('d')
  await expect(page.locator('#power')).toBeHidden()
  await page.locator('#ride').click()
  await expect(page.locator('#ride')).toHaveText('Resume')
  await expect(page.locator('#notice')).toContainText('Reconnect')
  await page.locator('#devices').click()
  await page.locator('#trainer').click()
  await expect(page.locator('#trainer')).toHaveText('Disconnect')
  await page.getByRole('button',{name:'Close',exact:true}).first().click()
  await page.locator('#ride').click()
  await expect(page.locator('#notice')).toContainText('Waiting for trainer power')
  await page.evaluate(() => window.trainer.stream(400))
  await expect(page.locator('#notice')).toContainText('Trainer power ready')
  await expect(page.locator('#progress')).toHaveAttribute('d',progress)
  await expect(page.locator('#ride')).toHaveText('Resume')
  await page.locator('#ride').click()
  await expect(page.locator('#ride')).toHaveText('Pause')
  await page.evaluate(() => window.trainer.disconnect())
  await page.locator('#devices').click()
  await page.getByRole('button',{name:'Use manual power',exact:true}).click()
  await page.getByRole('button',{name:'Close',exact:true}).first().click()
  await page.locator('#power').fill('400')
  await page.locator('#ride').click()
  await expect(page.locator('#ride')).toHaveText('Pause')
  await expect(page.locator('#watts')).toHaveText('400')
})

test('route selection resets the ride and updates the route map', async ({page}) => {
  test.setTimeout(180000)
  await page.getByRole('button',{name:'Start ride',exact:true}).click()
  await expect(page.locator('#time')).not.toHaveText('00:00')
  const original = await page.locator('#line').getAttribute('d')
  await page.locator('#choose').click()
  page.once('dialog',dialog => dialog.accept())
  await page.getByRole('button',{name:/Kamas Loop/}).click()
  await expect(page.locator('#name')).toHaveText('Kamas Loop')
  await expect(page.locator('#scene')).toHaveAttribute('data-scenery','authored',{timeout:120000})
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

test('quality selection applies immediately and survives reload', async ({page}) => {
  test.setTimeout(240000)
  await page.getByRole('button',{name:'Devices',exact:true}).click()
  await expect(page.getByLabel('Quality')).toHaveValue('auto')
  await page.getByLabel('Quality').selectOption('low')
  await expect(page.locator('#scene')).toHaveAttribute('data-quality','low')
  await expect(page.locator('#scene')).toHaveAttribute('data-terrain-quality','low',{timeout:120000})
  await page.getByLabel('Quality').selectOption('medium')
  await expect(page.locator('#scene')).toHaveAttribute('data-scenery','authored')
  await expect(page.locator('#scene')).toHaveAttribute('data-terrain-quality','medium',{timeout:120000})
  await page.getByLabel('Quality').selectOption('high')
  await page.getByLabel('Quality').selectOption('low')
  await expect(page.locator('#scene')).toHaveAttribute('data-terrain-quality','low',{timeout:120000})
  await expect.poll(() => page.evaluate(() => localStorage.getItem('velo-utah:quality'))).toBe('low')
  await page.reload()
  await page.getByRole('button',{name:'Devices',exact:true}).click()
  await expect(page.getByLabel('Quality')).toHaveValue('low')
  await expect(page.locator('#scene')).toHaveAttribute('data-quality','low')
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
  test.setTimeout(180000)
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

test('authored scenery survives lighting cycles and repeated lidar rides',async ({page}) => {
  test.setTimeout(900000)
  const scene = page.locator('#scene')
  const stats = () => page.evaluate(() => ({
    ...window.__veloTest.stats(),...window.__gpu(window.__veloTest.cells())
  }))
  const seek = async distance => {
    const before = await stats()
    await page.evaluate(d => window.__veloTest.seek(d),distance)
    await expect.poll(async () => (await stats()).frame).toBeGreaterThan(before.frame)
    await expect(scene).toHaveAttribute('data-scenery','authored',{timeout:120000})
    await page.waitForTimeout(500)
  }
  const lighting = async name => {
    const before = await stats()
    await page.locator('#devices').click()
    await page.locator('#lighting').selectOption(name)
    await page.getByRole('button',{name:'Close',exact:true}).first().click()
    await expect.poll(async () => (await stats()).frame).toBeGreaterThan(before.frame)
    expect((await stats()).lighting).toBe(name)
    await expect(scene).toHaveAttribute('data-scenery','authored')
  }
  await seek(1000)
  const ride = async () => {
    for (const distance of [1400,2400,4000,1000]) await seek(distance)
    for (const name of ['dawn','midday','dusk','golden']) await lighting(name)
  }
  await ride()
  await ride()
  const warmed = await stats()
  await ride()
  const after = await stats()
  await test.info().attach('gpu-resource-samples',{
    body:Buffer.from(JSON.stringify({warmed,after})),contentType:'application/json'
  })
  console.log('GPU resource samples:',JSON.stringify({warmed,after}))
  expect(after.contextLost).toBe(false)
  expect(after.textures).toBe(warmed.textures)
  expect(after.geometries).toBe(warmed.geometries)
  expect(after.programs).toBe(warmed.programs)
  expect(after.buffers).toBe(warmed.buffers)
  expect(after.bytes).toBe(warmed.bytes)
  expect(after.orphanCells).toBe(0)
  expect(after.cellReplacements).toBeGreaterThan(0)
  await lighting('dusk')
  await page.reload()
  await seek(1000)
  expect((await stats()).lighting).toBe('dusk')
  await lighting('midday')
  expect((await stats()).contextLost).toBe(false)
})
