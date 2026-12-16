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

// FTMS completes commands via indications, independently of GATT write completion.
export async function controller(point) {
  let pending
  point.addEventListener('characteristicvaluechanged', () => {
    const v = point.value
    if (pending && v.byteLength >= 3 && v.getUint8(0) === 0x80 && v.getUint8(1) === pending.op) {
      const code = v.getUint8(2)
      if (code === 1) pending.resolve()
      else pending.reject(Error(`Trainer rejected command ${pending.op} (FTMS ${code}).`))
    }
  })
  await point.startNotifications()
  async function send(bytes) {
    let timer
    const confirmation = new Promise((resolve,reject) => {
      pending = {op:bytes[0],resolve,reject}
      timer = setTimeout(() => reject(Error('Trainer response timed out.')),3500)
    })
    try {
      await Promise.all([point.writeValueWithResponse(new Uint8Array(bytes)),confirmation])
    } finally {
      clearTimeout(timer)
      pending = null
    }
  }
  await send([0]) // Request control
  await send([7]) // Start/resume
  let queue = Promise.resolve()
  return grade => {
    queue = queue.then(() => send(simulation(grade)))
    return queue
  }
}

export async function connect(kind, update, lost) {
  if (!navigator.bluetooth) throw Error('Bluetooth requires Chrome or Edge on localhost or HTTPS.')
  const bike = kind === 'trainer'
  const serviceId = bike ? 0x1826 : 0x180d
  const device = await navigator.bluetooth.requestDevice({filters:[{services:[serviceId]}]})
  try {
    const server = await device.gatt.connect()
    const service = await server.getPrimaryService(serviceId)
    const sensor = await service.getCharacteristic(bike ? 0x2ad2 : 0x2a37)
    sensor.addEventListener('characteristicvaluechanged', () => {
      try {
        update(bike ? bikeData(sensor.value) : {heart:heartData(sensor.value)})
      } catch (error) {
        device.gatt.disconnect()
        lost(error.message)
      }
    })
    await sensor.startNotifications()
    device.addEventListener('gattserverdisconnected', () => lost(`${device.name || kind} disconnected.`), {once:true})
    return {
      name:device.name || kind,
      control:async () => controller(await service.getCharacteristic(0x2ad9)),
      disconnect:() => device.gatt.disconnect()
    }
  } catch (error) {
    device.gatt.disconnect()
    throw error
  }
}
