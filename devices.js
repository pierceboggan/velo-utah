export function bikeData(view) {
  const flags = view.getUint16(0,true)
  let offset = flags & 1 ? 2 : 4
  if (flags & 2) offset += 2
  const data = {}
  if (flags & 4) {
    data.cadence = view.getUint16(offset,true)/2
    offset += 2
  }
  if (flags & 8) offset += 2
  if (flags & 16) offset += 3
  if (flags & 32) offset += 2
  if (flags & 64) data.power = Math.max(0,view.getInt16(offset,true))
  return data
}

export function heartData(view) {
  return view.getUint8(0)&1 ? view.getUint16(1,true) : view.getUint8(1)
}

export function simulation(grade) {
  const bytes = new Uint8Array([0x11,0,0,0,0,40,51])
  new DataView(bytes.buffer).setInt16(3,Math.round(100*Math.max(-5,Math.min(10,grade))),true)
  return bytes
}

export class GradeNotConfirmed extends Error {}

// FTMS completes commands via indications, independently of GATT write completion.
export async function controller(point, signal) {
  let pending
  const indicate = () => {
    const v = point.value
    if (pending && v.byteLength >= 3 && v.getUint8(0) === 0x80 && v.getUint8(1) === pending.op) {
      const code = v.getUint8(2)
      if (code === 1) pending.resolve()
      else pending.reject(Error(`Trainer rejected command ${pending.op} (FTMS ${code}).`))
    }
  }
  signal?.throwIfAborted()
  point.addEventListener('characteristicvaluechanged',indicate,{signal})
  async function send(bytes) {
    signal?.throwIfAborted()
    let timer
    let abort
    const confirmation = new Promise((resolve,reject) => {
      pending = {op:bytes[0],resolve,reject}
    })
    const interrupted = new Promise((_,reject) => {
      timer = setTimeout(() => reject(Error('Trainer response timed out.')),3500)
      abort = () => reject(signal.reason)
      signal?.addEventListener('abort',abort,{once:true})
    })
    try {
      const write = async () => point.writeValueWithResponse(new Uint8Array(bytes))
      await Promise.race([Promise.all([confirmation,write()]),interrupted])
    } finally {
      clearTimeout(timer)
      signal?.removeEventListener('abort',abort)
      pending = null
    }
  }
  try {
    await point.startNotifications()
    await send([0]) // Request control
    await send([7]) // Start/resume
  } catch (error) {
    point.removeEventListener('characteristicvaluechanged',indicate)
    throw error
  }
  let queued, sending = false, failures = 0, stopped
  async function drain() {
    sending = true
    while (queued) {
      const current = queued
      queued = null
      try {
        const command = simulation(current.grade)
        try {
          await send(command)
        } catch (error) {
          if (queued || signal?.aborted) throw error
          await send(command)
        }
        failures = 0
        current.resolve()
      } catch (error) {
        if (signal?.aborted || ++failures >= 3) {
          stopped = error
          point.removeEventListener('characteristicvaluechanged',indicate)
          current.reject(error)
          queued?.reject(error)
          queued = null
        } else current.reject(new GradeNotConfirmed(error.message,{cause:error}))
      }
    }
    sending = false
  }
  return grade => {
    if (stopped || signal?.aborted) return Promise.reject(stopped || signal.reason)
    queued ??= Promise.withResolvers()
    queued.grade = grade
    const result = queued.promise
    if (!sending) void drain()
    return result
  }
}

export async function connect(kind, update, lost, {reconnecting,reconnected} = {}) {
  if (!navigator.bluetooth) throw Error('Bluetooth requires Chrome or Edge on localhost or HTTPS.')
  const bike = kind === 'trainer'
  const serviceId = bike ? 0x1826 : 0x180d
  const device = await navigator.bluetooth.requestDevice({filters:[{services:[serviceId]}]})
  const name = device.name || kind
  const disconnected = `${name} disconnected.`
  let link, opening, closed = false, retry, deadline, delay, lastError
  function close(reason) {
    if (closed) return
    closed = true
    clearTimeout(retry)
    clearTimeout(deadline)
    device.removeEventListener('gattserverdisconnected',onDisconnect)
    opening?.abort()
    link?.lifetime.abort()
    link = null
    device.gatt.disconnect()
    if (reason) lost(reason)
  }
  async function open() {
    const lifetime = opening = new AbortController()
    const {signal} = lifetime
    try {
      const server = await device.gatt.connect()
      signal.throwIfAborted()
      const service = await server.getPrimaryService(serviceId)
      const sensor = await service.getCharacteristic(bike ? 0x2ad2 : 0x2a37)
      signal.throwIfAborted()
      const initial = {}
      sensor.addEventListener('characteristicvaluechanged', () => {
        try {
          const data = bike ? bikeData(sensor.value) : {heart:heartData(sensor.value)}
          if (link?.lifetime === lifetime) update(data)
          else Object.assign(initial,data)
        } catch (error) {
          if (link?.lifetime === lifetime) close(error.message)
          else lifetime.abort(error)
        }
      },{signal})
      await sensor.startNotifications()
      signal.throwIfAborted()
      if (Object.keys(initial).length) update(initial)
      link = {service,lifetime}
    } finally {
      if (!link) lifetime.abort()
      opening = null
    }
  }
  function scheduleRetry() {
    retry = setTimeout(async () => {
      try {
        await open()
      } catch (error) {
        if (closed) return
        lastError = error.message
        device.gatt.disconnect()
        delay = Math.min(delay*2,8000)
        scheduleRetry()
        return
      }
      if (closed || !link) return
      clearTimeout(deadline)
      reconnected?.()
    },delay)
  }
  function onDisconnect() {
    if (!link) {
      opening?.abort(Error(disconnected))
      return
    }
    link.lifetime.abort()
    link = null
    if (!bike) {
      close(disconnected)
      return
    }
    delay = 1000
    lastError = ''
    deadline = setTimeout(() => close(`Could not reconnect to ${name}.${lastError ? ` ${lastError}` : ''}`),30000)
    scheduleRetry()
    reconnecting?.()
  }
  device.addEventListener('gattserverdisconnected',onDisconnect)
  try {
    await open()
  } catch (error) {
    close()
    throw error
  }
  return {
    name,
    get connected() { return !!link },
    control:async () => {
      if (!link) throw Error(disconnected)
      link.control?.abort()
      link.control = new AbortController()
      const signal = AbortSignal.any([link.lifetime.signal,link.control.signal])
      const point = await link.service.getCharacteristic(0x2ad9)
      return controller(point,signal)
    },
    disconnect:() => close(disconnected)
  }
}
