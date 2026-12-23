import {test as base,expect} from '@playwright/test'
import {readFile} from 'node:fs/promises'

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
      document.addEventListener('webglcontextlost',() => {
        if (!window.__loseContext) throw Error('Unexpected WebGL context loss')
      },true)
    })
    await use(page)
    expect(errors).toEqual([])
  }
})

test.beforeEach(async ({page},info) => {
  if (/trainer|disconnect/.test(info.title)) await installTrainer(page)
  if (info.title.startsWith('ride audio')) await page.addInitScript(() => {
    localStorage.setItem('velo-utah:quality','low')
    const NativeAudioContext = window.AudioContext
    window.AudioContext = class extends NativeAudioContext {
      constructor() {
        super()
        window.rideAudioContext = this
      }
    }
  })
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

test('screen wake lock follows ride activity and recovers after system release', async ({page}) => {
  await page.evaluate(() => {
    const locks = []
    let hidden = false
    Object.defineProperty(document,'hidden',{get:() => hidden})
    Object.defineProperty(navigator,'wakeLock',{value:{
      async request(type) {
        const lock = Object.assign(new EventTarget(),{type,released:false,async release() {
          this.released = true
          this.dispatchEvent(new Event('release'))
        }})
        locks.push(lock)
        return lock
      }
    }})
    window.testWakeLock = {
      status:() => locks.map(({type,released}) => ({type,released})),
      release:() => locks.at(-1)?.release(),
      setHidden(value) {
        hidden = value
        document.dispatchEvent(new Event('visibilitychange'))
      }
    }
  })
  const status = () => page.evaluate(() => window.testWakeLock.status())
  const held = {type:'screen',released:false}, released = {type:'screen',released:true}
  const ride = page.locator('#ride')
  await ride.click()
  await expect.poll(status).toEqual([held])

  await page.evaluate(() => window.testWakeLock.release())
  await page.evaluate(() => window.testWakeLock.setHidden(false))
  await expect.poll(status).toEqual([released,held])

  await page.evaluate(() => window.testWakeLock.setHidden(true))
  await expect(ride).toHaveText('Resume')
  await page.evaluate(() => window.testWakeLock.setHidden(false))
  expect(await status()).toEqual([released,released])
  await ride.click()
  await expect.poll(status).toEqual([released,released,held])

  page.once('dialog',dialog => dialog.accept())
  await page.locator('#endRide').click()
  await expect(ride).toHaveText('Ride again')
  await expect.poll(status).toEqual([released,released,released])
})

test('screen wake lock granted after pause is released', async ({page}) => {
  await page.evaluate(() => {
    let grant
    const lock = Object.assign(new EventTarget(),{released:false,async release() {
      this.released = true
    }})
    Object.defineProperty(navigator,'wakeLock',{value:{
      request:() => new Promise(resolve => { grant = () => resolve(lock) })
    }})
    window.testWakeLock = {grant:() => grant(),released:() => lock.released}
  })
  const ride = page.locator('#ride')
  await ride.click()
  await expect(ride).toHaveText('Pause')
  await ride.click()
  await expect(ride).toHaveText('Resume')
  await page.evaluate(() => window.testWakeLock.grant())
  await expect.poll(() => page.evaluate(() => window.testWakeLock.released())).toBe(true)
})

test('WebGL context loss checkpoints the ride and redraws before manual resume', async ({page}) => {
  const stats = () => page.evaluate(() => window.__veloTest.stats())
  await expect.poll(async () => (await stats()).textures).toBeGreaterThan(0)
  await page.locator('#power').fill('400')
  await page.getByRole('button',{name:'Start ride',exact:true}).click()
  await expect(page.locator('#progress')).not.toHaveAttribute('d','M0,0v48')
  await expect(page.locator('#distance')).not.toHaveText('0.00')
  await page.evaluate(() => {
    const gl = document.querySelector('#scene').getContext('webgl2')
    window.__loseContext = gl.getExtension('WEBGL_lose_context')
    window.__loseContext.loseContext()
  })

  const resume = page.getByRole('button',{name:'Resume',exact:true})
  await expect(resume).toBeDisabled()
  await expect(page.locator('#notice')).toContainText('3D graphics interrupted')
  expect((await stats()).contextLost).toBe(true)
  await expect.poll(async () => (await savedCheckpoint(page))?.events.map(event => event.type)).toEqual(['start','stop'])
  const checkpoint = await savedCheckpoint(page)
  expect(checkpoint.samples.at(-1).distanceMeters).toBeGreaterThan(0)
  const progress = await page.locator('#progress').getAttribute('d')
  await page.locator('body').press('Space')
  await expect(resume).toBeDisabled()
  await expect(page.locator('#progress')).toHaveAttribute('d',progress)

  const pixel = await page.evaluate(() => new Promise(resolve => {
    const canvas = document.querySelector('#scene')
    canvas.addEventListener('webglcontextrestored',() => requestAnimationFrame(() => {
      const gl = canvas.getContext('webgl2')
      const rgba = new Uint8Array(4)
      gl.readPixels(gl.drawingBufferWidth >> 1,gl.drawingBufferHeight >> 1,1,1,gl.RGBA,gl.UNSIGNED_BYTE,rgba)
      resolve([...rgba])
    }),{once:true})
    window.__loseContext.restoreContext()
    delete window.__loseContext
  }))
  expect(pixel.slice(0,3).some(channel => channel > 0)).toBe(true)
  expect((await stats()).frame).toBeGreaterThan(0)
  await expect(page.locator('#notice')).toBeHidden()
  await expect(resume).toBeEnabled()
  await expect(page.locator('#progress')).toHaveAttribute('d',progress)
  await resume.click()
  await expect(page.locator('#progress')).not.toHaveAttribute('d',progress)
})

test('garage previews, cancels and saves a look without losing progress, including offline', async ({page,context}) => {
  test.setTimeout(240000)
  await page.emulateMedia({reducedMotion:'reduce'})
  const open = page.getByRole('button',{name:'Garage'})
  const dialog = page.getByRole('dialog',{name:'Garage'})
  const frame = dialog.getByRole('combobox',{name:'Frame',exact:true})
  await page.getByRole('button',{name:'Start ride'}).click()
  await expect(page.locator('#time')).not.toHaveText('00:00')
  await open.click()
  const pausedTime = await page.locator('#time').innerText()
  await expect(frame).toBeFocused()
  await expect(frame).toHaveValue('endurance')
  const preview = dialog.getByRole('img',{name:'3D preview of your bike and kit'})
  const initial = await preview.screenshot()
  await frame.press('End')
  await dialog.getByLabel('Wheel depth').selectOption('deep')
  await dialog.getByLabel('Jersey',{exact:true}).fill('#24bb89')
  await expect.poll(async () => (await preview.screenshot()).equals(initial)).toBe(false)
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  await open.click()
  await expect(frame).toHaveValue('endurance')
  await frame.selectOption('aero')
  await dialog.getByLabel('Wheel depth').selectOption('deep')
  await dialog.getByRole('button',{name:'Save look'}).click()
  await expect(dialog).toBeHidden()
  await expect(page.locator('#time')).toHaveText(pausedTime)
  await expect(page.getByRole('button',{name:'Resume'})).toBeVisible()
  await page.evaluate(async () => { await navigator.serviceWorker.ready })
  await context.setOffline(true)
  await page.reload()
  await open.click()
  await expect(frame).toHaveValue('aero')
  await expect(dialog.getByLabel('Wheel depth')).toHaveValue('deep')
  await dialog.getByRole('button',{name:'Reset to defaults'}).click()
  await expect(frame).toHaveValue('endurance')
  await dialog.getByRole('button',{name:'Cancel'}).click()
  await open.click()
  await expect(frame).toHaveValue('aero')
})

test('ride audio waits for a gesture, pauses and remembers settings offline', async ({page,context}) => {
  const state = () => page.evaluate(() => window.rideAudioContext?.state ?? 'uncreated')
  expect(await state()).toBe('uncreated')
  await page.locator('#power').fill('240')
  await page.locator('#ride').click()
  await expect.poll(state).toBe('running')
  await page.locator('#ride').click()
  await expect.poll(state).toBe('suspended')

  await page.locator('#devices').click()
  await page.locator('#soundVolume').fill('35')
  await page.locator('#soundBalance').fill('65')
  await page.locator('#soundMute').check()
  await page.evaluate(async () => { await navigator.serviceWorker.ready })
  await context.setOffline(true)
  await page.reload()
  await expect(page.locator('#grade')).toHaveText(/-?\d+\.\d%/)
  await page.locator('#ride').click()
  await expect(page.locator('#ride')).toHaveText('Pause')
  expect(await state()).toBe('uncreated')
  await page.locator('#devices').click()
  await expect(page.locator('#soundVolume')).toHaveValue('35')
  await expect(page.locator('#soundBalance')).toHaveValue('65')
  await expect(page.locator('#soundMute')).toBeChecked()
  await page.locator('#soundMute').uncheck()
  await page.locator('#settings').getByRole('button',{name:'Close',exact:true}).click()
  await page.locator('#ride').click()
  await expect.poll(state).toBe('running')
  await expect(page.locator('#soundError')).toBeEmpty()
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
    let connections = 0, pairings = 0, available = true
    device.gatt = {
      connect:async () => {
        connections++
        if (!available) throw Error('Trainer is out of range')
        return {getPrimaryService:async () => ({
          getCharacteristic:async id => id === 0x2ad2 ? sensor : point
        })}
      },
      disconnect:() => device.dispatchEvent(new Event('gattserverdisconnected'))
    }
    Object.defineProperty(navigator,'bluetooth',{value:{requestDevice:async () => {
      pairings++
      return device
    }}})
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
      disconnect:(inRange = true) => {
        clearInterval(timer)
        available = inRange
        device.gatt.disconnect()
      },
      writes,
      get connections() { return connections },
      get pairings() { return pairings }
    }
  })
}

async function simulatedTrainer(page) {
  await page.locator('#devices').click()
  await page.locator('#trainer').click()
  await expect(page.locator('#trainer')).toHaveText('Disconnect')
}

function savedCheckpoint(page) {
  return page.evaluate(async () => (await window.__veloTest.loadRideState()).checkpoint)
}

test('trainer start waits for power and accepts zero watts without auto-starting', async ({page}) => {
  await simulatedTrainer(page)
  await page.getByRole('button',{name:'Close',exact:true}).first().click()
  await page.locator('#ride').click()
  await expect(page.locator('#ride')).toHaveText('Start ride')
  await expect(page.locator('#notice')).toContainText('Waiting for trainer power')
  expect(await savedCheckpoint(page)).toBeNull()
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
  const paused = await savedCheckpoint(page)
  expect(paused.events.map(event => event.type)).toEqual(['start','stop'])
  await expect.poll(() => page.evaluate(() => window.trainer.writes.at(-1))).toEqual([17,0,0,0,0,40,51])
  await page.locator('#ride').click()
  await expect(page.locator('#ride')).toHaveText('Resume')
  await expect(page.locator('#progress')).toHaveAttribute('d',progress)
  expect(await savedCheckpoint(page)).toEqual(paused)
  await page.evaluate(() => window.trainer.stream(0))
  await expect(page.locator('#notice')).toContainText('Trainer power ready')
  await expect(page.locator('#time')).toHaveText(time)
  await expect(page.locator('#progress')).toHaveAttribute('d',progress)
  await expect(page.locator('#ride')).toHaveText('Resume')
  await page.locator('#ride').click()
  await expect(page.locator('#ride')).toHaveText('Pause')
  expect((await savedCheckpoint(page)).events.map(event => event.type)).toEqual(['start','stop','start'])
})

test('trainer reconnect restores flat resistance and waits for explicit resume or manual power', async ({page}) => {
  await simulatedTrainer(page)
  await page.locator('#control').check()
  await page.getByRole('button',{name:'Close',exact:true}).first().click()
  await page.evaluate(() => window.trainer.stream(400))
  await page.locator('#ride').click()
  await expect(page.locator('#progress')).not.toHaveAttribute('d','M0,0v48')
  const before = await page.evaluate(() => {
    window.trainer.disconnect()
    return window.trainer.writes.length
  })
  await expect(page.locator('#ride')).toHaveText('Resume')
  const progress = await page.locator('#progress').getAttribute('d')
  await expect(page.locator('#power')).toBeHidden()
  await page.locator('#ride').click()
  await expect(page.locator('#ride')).toHaveText('Resume')
  await expect.poll(() => page.evaluate(() => window.trainer.connections)).toBe(2)
  expect(await page.evaluate(() => window.trainer.pairings)).toBe(1)
  await expect.poll(() => page.evaluate(index => window.trainer.writes.slice(index),before))
    .toEqual([[0],[7],[17,0,0,0,0,40,51]])
  await expect(page.locator('#notice')).toContainText('Waiting for trainer power')
  await page.evaluate(() => window.trainer.stream(400))
  await expect(page.locator('#notice')).toContainText('Trainer power ready')
  await expect(page.locator('#progress')).toHaveAttribute('d',progress)
  await expect(page.locator('#ride')).toHaveText('Resume')
  await page.locator('#ride').click()
  await expect(page.locator('#ride')).toHaveText('Pause')
  await page.evaluate(() => window.trainer.disconnect(false))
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

test('imported ride recovers paused and can be ended or discarded', async ({page,context}) => {
  await page.locator('#choose').click()
  await page.locator('#file').setInputFiles({
    name:'Recovery.gpx',mimeType:'application/gpx+xml',
    buffer:Buffer.from('<gpx><trk><trkseg><trkpt lat="40.6" lon="-111.5"><ele>2000</ele></trkpt><trkpt lat="40.61" lon="-111.5"><ele>2050</ele></trkpt></trkseg></trk></gpx>')
  })
  await page.locator('#ride').click()
  await expect.poll(async () => (await savedCheckpoint(page))?.samples.at(-1)?.elapsedSeconds).toBeGreaterThanOrEqual(5)
  await page.locator('#ride').click()
  await expect.poll(async () => (await savedCheckpoint(page))?.events.at(-1)?.type).toBe('stop')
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
  await page.evaluate(async () => { await navigator.serviceWorker.ready })
  await context.setOffline(true)
  await page.reload()
  const [download] = await Promise.all([
    page.waitForEvent('download',{timeout:30000}),
    page.locator('#downloadRide').click()
  ])
  expect(download.suggestedFilename()).toBe('Recovery.fit')
  const file = await download.createReadStream()
  const chunks = []
  for await (const chunk of file) chunks.push(chunk)
  expect(Buffer.concat(chunks).subarray(8,12).toString()).toBe('.FIT')
  await context.setOffline(false)
  await page.reload()
  await expect(page.locator('#downloadRide')).toBeVisible()
  await page.locator('#ride').click()
  page.once('dialog',dialog => dialog.accept())
  await page.locator('#discardRide').click()
  await expect(page.locator('#discardRide')).toBeHidden()
  await page.reload()
  await expect(page.locator('#ride')).toHaveText('Start ride')
})

test('active ride recovers its committed checkpoint without a final pause', async ({page}) => {
  await page.evaluate(() => {
    // Suppress the graceful save on reload to model a tab that exits abruptly.
    document.addEventListener('visibilitychange',event => event.stopImmediatePropagation(),true)
    window.addEventListener('pagehide',event => event.stopImmediatePropagation(),true)
  })
  await page.locator('#ride').click()
  await expect.poll(async () => (await savedCheckpoint(page))?.samples.at(-1)?.elapsedSeconds).toBeGreaterThanOrEqual(5)
  const active = await savedCheckpoint(page)
  expect(active.events.map(event => event.type)).toEqual(['start'])
  await page.reload()
  await expect(page.locator('#ride')).toHaveText('Resume')
  const recovered = await savedCheckpoint(page)
  expect(recovered.samples.slice(0,active.samples.length)).toEqual(active.samples)
  expect(recovered.events).toEqual([...active.events,{timestamp:recovered.samples.at(-1).timestamp,type:'stop'}])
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
  for (const name of ['Empire Pass','Kamas Loop','Park City Town Loop','Guardsman Pass']) {
    await page.locator('#choose').click()
    await expect(page.getByRole('button',{name:new RegExp(name)})).toContainText('Steepest 100 m:')
    await page.getByRole('button',{name:new RegExp(name)}).click()
    await expect(page.locator('#routePreview')).toContainText('Steepest 100 m:')
    if (name === 'Park City Town Loop')
      await expect(page.locator('#source')).toHaveText('USGS 3DEP · © OpenStreetMap contributors')
    await expect(page.locator('#remainingLabel')).toHaveText(name.endsWith('Loop') ? 'Route distance left' : 'To summit')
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

test('ZWO parser expands intervals, interpolates ramps and rejects unsupported definitions', async ({page}) => {
  const source = await readFile(new URL('../workout.js',import.meta.url),'utf8')
  const results = await page.evaluate(async source => {
    const url = URL.createObjectURL(new Blob([source],{type:'text/javascript'}))
    const {parseWorkout,workoutAt} = await import(url)
    URL.revokeObjectURL(url)
    const workout = parseWorkout(`<workout_file><name>Synthetic</name><sportType>bike</sportType><workout>
      <Warmup Duration="10" PowerLow=".4" PowerHigh=".8"/>
      <IntervalsT Repeat="2" OnDuration="4" OffDuration="3" OnPower="1.2" OffPower=".5"/>
      <Ramp Duration="4" PowerLow=".8" PowerHigh=".4"/><FreeRide Duration="5"/>
      <Cooldown Duration="10" PowerLow=".6" PowerHigh=".3"/>
    </workout></workout_file>`)
    const invalid = [
      '<workout_file><workout><SteadyState Duration="5" Power=""/></workout></workout_file>',
      '<workout_file><workout><IntervalsT Repeat="1.5" OnDuration="1" OffDuration="1" OnPower="1" OffPower=".5"/></workout></workout_file>',
      '<workout_file><workout><SteadyState Duration="5" Power="1" Cadence="90"/></workout></workout_file>',
      '<workout_file><workout><SteadyState Duration="5" Power="1"><textevent timeoffset="1" message="x"/></SteadyState></workout></workout_file>',
      '<workout_file><workout><constructor/></workout></workout_file>',
      '<workout_file><sportType>run</sportType><workout><FreeRide Duration="1"/></workout></workout_file>',
      '<workout_file><workout><FreeRide Duration="0"/></workout></workout_file>',
      '<workout_file><workout><FreeRide Duration="86401"/></workout></workout_file>',
      '<workout_file>'
    ].map(xml => {
      try { parseWorkout(xml); return null } catch (error) { return error.message }
    })
    return {workout,targets:[0,5,10,14,17,21,24,26,28,33,43].map(t => workoutAt(workout,t,200)),invalid}
  },source)
  expect(results.workout.total).toBe(43)
  expect(results.workout.steps.map(step => step.label)).toEqual([
    'Warmup','Interval','Recovery','Interval','Recovery','Ramp','Free ride','Cooldown'
  ])
  expect(results.targets.map(step => step?.watts ?? null)).toEqual([80,120,240,100,240,100,160,120,null,120,null])
  expect(results.invalid.every(message => typeof message === 'string')).toBe(true)
})

test('workout import follows active ride time and survives route changes', async ({page}) => {
  test.setTimeout(180000)
  await page.locator('#choose').click()
  await page.getByRole('button',{name:/Kamas Loop/}).click()
  await page.locator('#workoutChoose').click()
  await page.locator('#ftp').fill('240')
  const upload = content => page.locator('#workoutFile').setInputFiles({
    name:'synthetic.zwo',mimeType:'application/xml',buffer:Buffer.from(content)
  })
  await upload('<workout_file><workout><Unsupported/></workout></workout_file>')
  await expect(page.locator('#workoutError')).toContainText('Unsupported workout step')
  await upload('<workout_file><name>Test session</name><workout><SteadyState Duration="2" Power=".5"/><FreeRide Duration="30"/></workout></workout_file>')
  await expect(page.locator('#workoutName')).toHaveText('Test session')
  await expect(page.locator('#workoutTarget')).toHaveText('120 W')
  await page.getByRole('button',{name:'Start ride',exact:true}).click()
  await expect(page.locator('#workoutTarget')).toHaveText('Free ride')
  await expect(page.locator('#workoutProgress')).not.toHaveAttribute('aria-valuenow','0')
  await page.getByRole('button',{name:'Pause',exact:true}).click()
  const step = await page.locator('#workoutStep').textContent()
  await page.waitForTimeout(1200)
  await expect(page.locator('#workoutStep')).toHaveText(step)
  await page.locator('#workoutChoose').click()
  await upload('<workout_file><name>Test session</name><workout><SteadyState Duration="2" Power=".5"/><FreeRide Duration="30"/></workout></workout_file>')
  await expect(page.locator('#workoutTarget')).toHaveText('120 W')
  await page.getByRole('button',{name:'Resume',exact:true}).click()
  await expect(page.locator('#workoutTarget')).toHaveText('Free ride')
  await page.locator('#choose').click()
  page.once('dialog',dialog => dialog.accept())
  await page.getByRole('button',{name:/Empire Pass/}).click()
  await expect(page.locator('#workoutTarget')).toHaveText('120 W')
})

test('workout builder saves to the local library and shows target vs actual power', async ({page}) => {
  test.setTimeout(180000)
  await page.locator('#power').fill('250')
  await page.locator('#workoutChoose').click()
  await page.locator('#ftp').fill('200')
  await expect(page.locator('#workoutLibrary')).toContainText('Sweet spot 2x10')
  await page.locator('#builderName').fill('Short blocks')
  await page.locator('#blockType').selectOption('intervals')
  await page.locator('#blockFields input[data-key=repeat]').fill('2')
  await page.locator('#blockFields input[data-key=on]').fill('20')
  await page.locator('#blockFields input[data-key=onPower]').fill('100')
  await page.locator('#blockFields input[data-key=off]').fill('20')
  await page.locator('#blockFields input[data-key=offPower]').fill('50')
  await page.locator('#blockAdd').click()
  await page.locator('#blockFields input[data-key=on]').fill('1')
  await page.locator('#blockAdd').click()
  await expect(page.locator('#workoutError')).toContainText('Interval seconds')
  await page.locator('#builderSave').click()
  await expect(page.locator('#workoutLibrary')).toContainText('Short blocks')
  expect(await page.evaluate(() => localStorage.getItem('velo-workouts'))).toContain('Short blocks')
  await page.getByRole('button',{name:'Start Short blocks'}).click()
  await expect(page.locator('#workoutTarget')).toHaveText('200 W')
  await expect(page.locator('#workoutNext')).toHaveText('Next: Recovery · 100 W')
  await page.getByRole('button',{name:'Start ride',exact:true}).click()
  await expect(page.locator('#workoutActual')).toContainText('Actual 250 W (+50 W)')
  await expect(page.locator('#workoutActual')).toHaveAttribute('data-state','high')
  await page.getByRole('button',{name:'Pause',exact:true}).click()
  await page.reload()
  await page.locator('#workoutChoose').click()
  await expect(page.locator('#workoutLibrary')).toContainText('Short blocks')
  await page.getByRole('button',{name:'Delete Short blocks'}).click()
  await expect(page.locator('#workoutLibrary')).not.toContainText('Short blocks')
})

test('workouts import after an offline reload', async ({page,context}) => {
  test.setTimeout(180000)
  await page.evaluate(async () => { await navigator.serviceWorker.ready })
  await context.setOffline(true)
  await page.reload({waitUntil:'domcontentloaded'})
  await expect(page.locator('#grade')).toHaveText(/-?\d+\.\d%/)
  await page.locator('#workoutChoose').click()
  await page.locator('#ftp').fill('240')
  await page.locator('#workoutFile').setInputFiles({
    name:'offline.zwo',mimeType:'application/xml',
    buffer:Buffer.from('<workout_file><name>Offline</name><workout><SteadyState Duration="10" Power=".75"/></workout></workout_file>')
  })
  await expect(page.locator('#workoutName')).toHaveText('Offline')
  await expect(page.locator('#workoutTarget')).toHaveText('180 W')
})

test('starter session validates FTP and can be removed', async ({page}) => {
  await page.locator('#workoutChoose').click()
  await page.locator('#ftp').fill('0')
  await page.locator('#starter').click()
  await expect(page.locator('#workouts')).toBeVisible()
  await page.locator('#ftp').fill('200')
  await page.locator('#starter').click()
  await expect(page.locator('#workoutName')).toHaveText('Starter session')
  await expect(page.locator('#workoutTarget')).toHaveText('100 W')
  await page.locator('#workoutChoose').click()
  await page.locator('#workoutClear').click()
  await expect(page.locator('#workoutDisplay')).toBeHidden()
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
    await expect(page.locator('#scene')).toHaveAttribute('data-drafting','active',{timeout:10000})
    await page.waitForTimeout(1000)
    await page.getByRole('button',{name:'Pause',exact:true}).click()
    const gap = await page.locator('#paceGap').textContent()
    await page.waitForTimeout(500)
    await expect(page.locator('#paceGap')).toHaveText(gap)
  }
})

test('group ride shows a labelled peloton, standings and draft feedback', async ({page}) => {
  test.setTimeout(180000)
  await expect(page.locator('#peloton')).toBeHidden()
  await page.locator('#devices').click()
  await page.getByLabel('Group ride (simulated peloton)').check()
  await page.getByLabel('Target (W/kg)').fill('3')
  await page.getByRole('button',{name:'Close',exact:true}).first().click()
  await page.locator('#power').fill('180')
  await page.getByRole('button',{name:'Start ride',exact:true}).click()
  await expect(page.locator('#peloton li')).toHaveCount(5)
  await expect(page.locator('#peloton li').first()).toContainText(/\d+ W/)
  await expect(page.locator('#draftStatus')).toContainText(/Drafting .* less drag/,{timeout:20000})
  await expect(page.locator('#scene')).toHaveAttribute('data-drafting','active')
  await expect(page.locator('.rider-label:not([hidden])').first()).toContainText(/ · \d+ W/)
})

test('all bundled routes work offline without cached scenery tiles', async ({page,context}) => {
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined))
  await context.setOffline(true)
  await page.evaluate(() => caches.delete('velo-utah-tiles'))
  await page.reload()
  await expect(page.locator('#grade')).toHaveText(/-?\d+\.\d%/)
  await expect(page.locator('#scene')).toHaveAttribute('data-scenery','procedural')
  for (const name of ['Empire Pass','Kamas Loop','Park City Town Loop','Guardsman Pass']) {
    await page.locator('#choose').click()
    await page.getByRole('button',{name:new RegExp(name)}).click()
    await expect(page.locator('#name')).toHaveText(name)
    await expect(page.locator('#grade')).toHaveText(/-?\d+\.\d%/)
  }
  await page.getByRole('button',{name:'Start ride',exact:true}).click()
  await expect(page.locator('#time')).not.toHaveText('00:00')
  await expect(page.locator('#notice')).toBeHidden()
})

// Keep the offline cache's asset downloads off this renderer resource test.
const sceneryTest = test.extend({serviceWorkers:'block'})
sceneryTest('authored scenery survives lighting cycles and repeated lidar rides',async ({page}) => {
  sceneryTest.setTimeout(900000)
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
  await sceneryTest.info().attach('gpu-resource-samples',{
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

test('ride summary opens after ending a ride and reflects saved route metrics',async ({page}) => {
  await page.locator('#power').fill('400')
  await page.getByRole('button',{name:'Start ride',exact:true}).click()
  await expect(page.locator('#speed')).not.toHaveText('0.0')
  await page.getByRole('button',{name:'Pause',exact:true}).click()
  await expect(page.locator('#time')).not.toHaveText('00:00')
  await page.evaluate(() => window.__veloTest.seek(200))
  page.once('dialog',dialog => dialog.accept())
  await page.locator('#endRide').click()
  await expect(page.locator('#summary')).toBeVisible()
  await expect(page.locator('#summaryKicker')).toHaveText('RIDE SAVED')
  await expect(page.locator('#summaryTitle')).toHaveText('Guardsman Pass')
  await expect(page.locator('#summaryDistance')).not.toHaveText('0.00')
  await expect(page.locator('#summaryTime')).not.toHaveText('00:00')
  await expect(page.locator('#summaryPower')).toHaveText('400')
  await expect(page.locator('#summaryDownload')).toBeVisible()
  await page.locator('#summaryCloseAction').click()
  await expect(page.locator('#summary')).toBeHidden()
})

test('mobile ride HUD keeps the live metrics, route and controls on screen',async ({page}) => {
  await page.setViewportSize({width:390,height:844})
  const boxes = await page.evaluate(() => Object.fromEntries(
    ['header','stats','map','workout','footer'].map(selector => {
      const element = document.querySelector(['header','footer'].includes(selector) ? selector : `.${selector}`)
      const {x,y,width,height} = element.getBoundingClientRect()
      return [selector,{x,y,width,height}]
    })
  ))
  expect(boxes.header.x).toBeGreaterThanOrEqual(0)
  expect(boxes.header.x+boxes.header.width).toBeLessThanOrEqual(390)
  expect(boxes.stats.x+boxes.stats.width).toBeLessThan(boxes.map.x)
  expect(boxes.map.x+boxes.map.width).toBeLessThanOrEqual(390)
  expect(boxes.workout.y+boxes.workout.height).toBeLessThan(boxes.footer.y)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
  const overflowingMetrics = await page.locator('.stat-tile').evaluateAll(tiles => tiles.flatMap(tile => {
    const value = tile.querySelector('.reading strong').getBoundingClientRect()
    const card = tile.getBoundingClientRect()
    return value.right > card.right+1 ? [{label:tile.querySelector(':scope > span').textContent,
      card:{left:card.left,right:card.right,width:card.width},
      value:{left:value.left,right:value.right,width:value.width,font:getComputedStyle(tile.querySelector('.reading strong')).fontSize}}] : []
  }))
  expect(overflowingMetrics).toEqual([])
  await expect(page.locator('#profile')).toHaveAttribute('aria-valuenow','0.0')
  await expect(page.locator('#gradient')).toHaveAttribute('data-gradient',/^(flat|uphill|steep|downhill)$/)
})
