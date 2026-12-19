const FIT_EPOCH_SECONDS = Date.UTC(1989, 11, 31) / 1000
const FIT_SIGNATURE = [0x2e, 0x46, 0x49, 0x54]

const FIELD = {
  latitude: { number: 0, size: 4, baseType: 0x85, invalid: 0x7fffffff },
  longitude: { number: 1, size: 4, baseType: 0x85, invalid: 0x7fffffff },
  altitude: { number: 2, size: 2, baseType: 0x84, invalid: 0xffff },
  heartRate: { number: 3, size: 1, baseType: 0x02, invalid: 0xff },
  cadence: { number: 4, size: 1, baseType: 0x02, invalid: 0xff },
  distance: { number: 5, size: 4, baseType: 0x86, invalid: 0xffffffff },
  speed: { number: 6, size: 2, baseType: 0x84, invalid: 0xffff },
  power: { number: 7, size: 2, baseType: 0x84, invalid: 0xffff },
  timestamp: { number: 253, size: 4, baseType: 0x86, invalid: 0xffffffff }
}

const SPORT = { generic: 0, running: 1, cycling: 2, walking: 11 }

export function encodeRecordedRide(activity) {
  const samples = activity.samples.map(({distanceMeters,...sample}) => ({...sample,distance:distanceMeters}))
  const events = activity.events.map(({timestamp,type}) => ({timestamp,paused:type === 'stop'}))
  return encodeFit({samples:[...samples,...events].sort((a,b) => a.timestamp-b.timestamp)})
}

function crc16(bytes) {
  let crc = 0
  for (const byte of bytes) {
    crc ^= byte
    for (let bit = 0; bit < 8; bit++)
      crc = crc & 1 ? (crc >>> 1) ^ 0xa001 : crc >>> 1
  }
  return crc
}

function bytesOf(size, write) {
  const buffer = new ArrayBuffer(size)
  write(new DataView(buffer))
  return new Uint8Array(buffer)
}

function uint16(value) {
  return bytesOf(2, view => view.setUint16(0, value, true))
}

function uint32(value) {
  return bytesOf(4, view => view.setUint32(0, value, true))
}

function fitTimestamp(value, index) {
  let milliseconds
  if (value instanceof Date) milliseconds = value.getTime()
  else if (typeof value === 'string') milliseconds = Date.parse(value)
  else if (typeof value === 'number') milliseconds = value
  if (!Number.isFinite(milliseconds))
    throw new TypeError(`samples[${index}].timestamp must be a Date, ISO-8601 string, or Unix milliseconds`)
  const timestamp = Math.round(milliseconds / 1000) - FIT_EPOCH_SECONDS
  if (timestamp < 0 || timestamp >= 0xffffffff)
    throw new RangeError(`samples[${index}].timestamp is outside the FIT timestamp range`)
  return { timestamp, milliseconds }
}

function optionalNumber(sample, key, index) {
  const value = sample[key]
  if (value === undefined || value === null) return undefined
  if (typeof value !== 'number')
    throw new TypeError(`samples[${index}].${key} must be a number when provided`)
  if (!Number.isFinite(value)) return undefined
  return value
}

function scaled(value, scale, maximum, key, index) {
  const result = Math.round(value * scale)
  if (!Number.isSafeInteger(result) || result < 0 || result >= maximum)
    throw new RangeError(`samples[${index}].${key} is outside the FIT range`)
  return result
}

function encodeField(field, value) {
  if (value === undefined) {
    if (field.size === 1) return [field.invalid]
    if (field.size === 2) return [...uint16(field.invalid)]
    return [...uint32(field.invalid)]
  }
  if (field.size === 1) return [value]
  if (field.size === 2) return [...uint16(value)]
  if (field.baseType === 0x85)
    return [...bytesOf(4, view => view.setInt32(0, value, true))]
  return [...uint32(value)]
}

function definition(local, global, fields) {
  return [
    0x40 | local, 0, 0, global & 0xff, global >>> 8, fields.length,
    ...fields.flatMap(field => [field.number, field.size, field.baseType])
  ]
}

function dataMessage(local, values) {
  return [local, ...values.flatMap(([field, value]) => encodeField(field, value))]
}

function message(local, global, fields, values) {
  return [...definition(local, global, fields), ...dataMessage(local, values)]
}

function field(number, size, baseType, invalid) {
  return { number, size, baseType, invalid }
}

function asSemicircles(degrees) {
  const semicircles = Math.round(degrees * (0x80000000 / 180))
  return Math.max(-0x7fffffff, Math.min(0x7fffffff, semicircles))
}

function summaryFields(samples) {
  const reported = key => samples.map(sample => sample[key]).filter(Number.isFinite)
  const values = key => {
    const data = reported(key)
    return data.length ? { average: Math.round(data.reduce((sum, item) => sum + item, 0) / data.length), maximum: Math.max(...data) } : {}
  }
  const heart = values('heartRate')
  const cadence = values('cadence')
  const power = values('power')
  const speeds = reported('speed')
  const result = {}
  if (heart.average !== undefined) {
    result.avgHeartRate = heart.average
    result.maxHeartRate = heart.maximum
  }
  if (cadence.average !== undefined) {
    result.avgCadence = cadence.average
    result.maxCadence = cadence.maximum
  }
  if (power.average !== undefined) {
    result.avgPower = power.average
    result.maxPower = power.maximum
  }
  if (speeds.length) {
    result.avgSpeed = Math.round(speeds.reduce((sum, item) => sum + item, 0) / speeds.length)
    result.maxSpeed = Math.max(...speeds)
  }
  return result
}

/**
 * Encode sampled activity telemetry as a standards-based Garmin FIT activity.
 *
 * @param {object} activity
 * @param {Array<object>} activity.samples Non-empty, chronological telemetry samples.
 * @param {Date|string|number} activity.samples[].timestamp Date, ISO-8601, or Unix milliseconds.
 * @param {number} [activity.samples[].latitude] Latitude in degrees.
 * @param {number} [activity.samples[].longitude] Longitude in degrees.
 * @param {number} [activity.samples[].altitude] Altitude in meters.
 * @param {number} [activity.samples[].distance] Cumulative distance in meters.
 * @param {number} [activity.samples[].speed] Speed in meters per second.
 * @param {number} [activity.samples[].heartRate] Heart rate in beats per minute.
 * @param {number} [activity.samples[].cadence] Cadence in revolutions per minute.
 * @param {number} [activity.samples[].power] Power in watts.
 * @param {boolean} [activity.samples[].paused] Timer pause state from this sample onward.
 * @param {'generic'|'running'|'cycling'|'walking'} [activity.sport='cycling'] FIT sport.
 * @param {boolean} [activity.complete=true] Include the final activity-stop message.
 * @returns {Uint8Array} Complete FIT file bytes, including header and file CRC.
 */
export function encodeFit({ samples, sport = 'cycling', complete = true } = {}) {
  if (!Array.isArray(samples) || samples.length === 0)
    throw new TypeError('samples must be a non-empty array')
  if (SPORT[sport] === undefined)
    throw new RangeError(`Unsupported sport: ${sport}`)
  if (typeof complete !== 'boolean')
    throw new TypeError('complete must be a boolean')

  const prepared = samples.map((sample, index) => {
    if (!sample || typeof sample !== 'object')
      throw new TypeError(`samples[${index}] must be an object`)
    const { timestamp, milliseconds } = fitTimestamp(sample.timestamp, index)
    const normalized = { timestamp, milliseconds }
    for (const key of ['latitude', 'longitude', 'altitude', 'distance', 'speed', 'heartRate', 'cadence', 'power']) {
      const value = optionalNumber(sample, key, index)
      if (value !== undefined) normalized[key] = value
    }
    if ((normalized.latitude === undefined) !== (normalized.longitude === undefined)) {
      delete normalized.latitude
      delete normalized.longitude
    }
    if (normalized.latitude !== undefined && (Math.abs(normalized.latitude) > 90 || Math.abs(normalized.longitude) > 180))
      throw new RangeError(`samples[${index}] coordinates are outside valid latitude/longitude ranges`)
    if (normalized.altitude !== undefined)
      normalized.altitude = scaled(normalized.altitude + 500, 5, 0xffff, 'altitude', index)
    if (normalized.distance !== undefined)
      normalized.distance = scaled(normalized.distance, 100, 0xffffffff, 'distance', index)
    if (normalized.speed !== undefined)
      normalized.speed = scaled(normalized.speed, 1000, 0xffff, 'speed', index)
    if (normalized.heartRate !== undefined)
      normalized.heartRate = scaled(normalized.heartRate, 1, 0xff, 'heartRate', index)
    if (normalized.cadence !== undefined)
      normalized.cadence = scaled(normalized.cadence, 1, 0xff, 'cadence', index)
    if (normalized.power !== undefined)
      normalized.power = scaled(normalized.power, 1, 0xffff, 'power', index)
    if (sample.paused !== undefined && typeof sample.paused !== 'boolean')
      throw new TypeError(`samples[${index}].paused must be a boolean`)
    normalized.paused = sample.paused
    return normalized
  })

  for (let i = 1; i < prepared.length; i++) {
    if (prepared[i].milliseconds < prepared[i - 1].milliseconds)
      throw new RangeError('samples must be in chronological order')
  }

  const records = prepared.map(sample => {
    const values = {}
    if (sample.latitude !== undefined) values.latitude = asSemicircles(sample.latitude)
    if (sample.longitude !== undefined) values.longitude = asSemicircles(sample.longitude)
    for (const key of ['altitude', 'heartRate', 'cadence', 'distance', 'speed', 'power'])
      if (sample[key] !== undefined) values[key] = sample[key]
    values.timestamp = sample.timestamp
    return { ...sample, encoded: values }
  })
  const recordKeys = ['latitude', 'longitude', 'altitude', 'heartRate', 'cadence', 'distance', 'speed', 'power']
    .filter(key => records.some(sample => sample.encoded[key] !== undefined))
  const recordFields = [...recordKeys.map(key => FIELD[key]), FIELD.timestamp]

  let paused = false
  const states = prepared.map(sample => {
    if (sample.paused !== undefined) paused = sample.paused
    return paused
  })
  let timerMilliseconds = 0
  for (let i = 1; i < prepared.length; i++)
    if (!states[i - 1]) timerMilliseconds += prepared[i].milliseconds - prepared[i - 1].milliseconds
  const start = records[0], end = records.at(-1)
  const elapsedSeconds = Math.max(0, end.timestamp - start.timestamp)
  const timerSeconds = Math.min(elapsedSeconds, Math.round(timerMilliseconds / 1000))
  const totalDistance = records.map(sample => sample.encoded.distance).filter(Number.isFinite).at(-1)
  const summary = summaryFields(records.map(sample => sample.encoded))
  const summaryFieldsForMessage = (isLap) => {
    const fields = [
      field(253, 4, 0x86, 0xffffffff),
      field(2, 4, 0x86, 0xffffffff)
    ]
    const values = [
      [fields[0], end.timestamp],
      [fields[1], start.timestamp]
    ]
    const append = (number, size, baseType, value, scale = 1) => {
      if (value === undefined) return
      const info = field(number, size, baseType, size === 1 ? 0xff : size === 2 ? 0xffff : 0xffffffff)
      fields.push(info)
      values.push([info, Math.round(value * scale)])
    }
    if (start.encoded.latitude !== undefined) {
      append(3, 4, 0x85, start.encoded.latitude)
      append(4, 4, 0x85, start.encoded.longitude)
      if (isLap) {
        append(5, 4, 0x85, end.encoded.latitude)
        append(6, 4, 0x85, end.encoded.longitude)
      }
    }
    append(7, 4, 0x86, elapsedSeconds, 1000)
    append(8, 4, 0x86, timerSeconds, 1000)
    append(9, 4, 0x86, totalDistance, 1)
    const avgSpeedField = isLap ? 13 : 14
    const maxSpeedField = isLap ? 14 : 15
    append(avgSpeedField, 2, 0x84, summary.avgSpeed)
    append(maxSpeedField, 2, 0x84, summary.maxSpeed)
    const avgHrField = isLap ? 15 : 16
    const maxHrField = isLap ? 16 : 17
    append(avgHrField, 1, 0x02, summary.avgHeartRate)
    append(maxHrField, 1, 0x02, summary.maxHeartRate)
    const avgCadenceField = isLap ? 17 : 18
    const maxCadenceField = isLap ? 18 : 19
    append(avgCadenceField, 1, 0x02, summary.avgCadence)
    append(maxCadenceField, 1, 0x02, summary.maxCadence)
    append(isLap ? 19 : 20, 2, 0x84, summary.avgPower)
    append(isLap ? 20 : 21, 2, 0x84, summary.maxPower)
    if (isLap) append(25, 1, 0x00, SPORT[sport])
    else {
      append(5, 1, 0x00, SPORT[sport])
      append(6, 1, 0x00, 0)
      append(25, 2, 0x84, 0)
      append(26, 2, 0x84, 1)
    }
    return { fields, values }
  }

  const bytes = []
  const fileFields = [
    field(0, 1, 0x00, 0xff),
    field(1, 2, 0x84, 0xffff),
    field(4, 4, 0x86, 0xffffffff)
  ]
  bytes.push(...message(0, 0, fileFields, [
    [fileFields[0], 4], [fileFields[1], 255], [fileFields[2], start.timestamp]
  ]))

  const eventFields = [
    field(253, 4, 0x86, 0xffffffff),
    field(0, 1, 0x00, 0xff),
    field(1, 1, 0x00, 0xff),
    field(4, 1, 0x02, 0xff)
  ]
  const timerEvent = (timestamp, eventType) => bytes.push(...message(1, 21, eventFields, [
    [eventFields[0], timestamp], [eventFields[1], 0], [eventFields[2], eventType], [eventFields[3], 0]
  ]))

  if (!states[0]) timerEvent(start.timestamp, 0)
  for (let i = 0; i < records.length; i++) {
    if (i && states[i] !== states[i - 1])
      timerEvent(records[i].timestamp, states[i] ? 1 : 0)
    bytes.push(...definition(2, 20, recordFields))
    bytes.push(...dataMessage(2, [
      ...recordKeys.map(key => [FIELD[key], records[i].encoded[key]]),
      [FIELD.timestamp, records[i].timestamp]
    ]))
  }
  if (!states.at(-1) && complete) timerEvent(end.timestamp, 1)

  const lapMessage = summaryFieldsForMessage(true)
  bytes.push(...message(3, 19, lapMessage.fields, lapMessage.values))
  const sessionMessage = summaryFieldsForMessage(false)
  bytes.push(...message(4, 18, sessionMessage.fields, sessionMessage.values))
  if (complete) {
    const activityFields = [
      field(253, 4, 0x86, 0xffffffff),
      field(0, 4, 0x86, 0xffffffff),
      field(1, 2, 0x84, 0xffff),
      field(2, 1, 0x00, 0xff),
      field(3, 1, 0x00, 0xff),
      field(4, 1, 0x00, 0xff)
    ]
    bytes.push(...message(5, 34, activityFields, [
      [activityFields[0], end.timestamp],
      [activityFields[1], timerSeconds * 1000],
      [activityFields[2], 1],
      [activityFields[3], 0],
      [activityFields[4], 26],
      [activityFields[5], 1]
    ]))
  }

  const header = [
    14, 0x20, 0x65, 0x08,
    ...uint32(bytes.length), ...FIT_SIGNATURE
  ]
  const headerCrc = crc16(header)
  const file = [...header, ...uint16(headerCrc), ...bytes]
  const fileCrc = crc16(file)
  return Uint8Array.from([...file, ...uint16(fileCrc)])
}
