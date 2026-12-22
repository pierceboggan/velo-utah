const LEGACY_KEY = 'velo-utah:ride-recording:v1'
const STORE = 'rides'
const CHUNKS = 'checkpoint-chunks'
const CHUNK_SIZE = 256
export const MAX_SAMPLES = 18000
const MAX_TRACES = 10
const MAX_TRACE_SAMPLES = 1500

let database

function open() {
  database ??= new Promise((resolve,reject) => {
    const request = indexedDB.open('velo-utah:ride-recording',1)
    request.onupgradeneeded = () => {
      request.result.createObjectStore(STORE)
      request.result.createObjectStore(CHUNKS)
    }
    request.onerror = () => reject(request.error)
    request.onsuccess = () => {
      const db = request.result
      db.onversionchange = () => {
        db.close()
        database = undefined
      }
      migrate(db).then(() => resolve(db),error => {
        db.close()
        reject(error)
      })
    }
  }).catch(error => {
    database = undefined
    throw error
  })
  return database
}

function transaction(db,mode,run) {
  return new Promise((resolve,reject) => {
    const tx = db.transaction([STORE,CHUNKS],mode,mode === 'readwrite' ? {durability:'strict'} : undefined)
    let result, failure
    tx.oncomplete = () => resolve(result)
    tx.onabort = () => reject(failure ?? tx.error ?? Error('Ride storage transaction was aborted.'))
    function guard(fn) {
      return () => {
        try {
          fn()
        } catch (error) {
          failure = error
          tx.abort()
        }
      }
    }
    // Queue dependent requests from success events while the transaction is active.
    guard(() => run(tx.objectStore(STORE),tx.objectStore(CHUNKS),(request,fn) => {
      request.onsuccess = guard(() => fn(request.result))
    },value => { result = value }))()
  })
}

function clearCheckpoint(store,chunks) {
  store.delete('checkpoint')
  store.delete('route')
  chunks.clear()
}

function appendCheckpoint(store,chunks,previous,activity,sampleCount,eventCount) {
  const {samples,events,...ride} = activity
  let chunk = previous?.chunks ?? 0
  let sample = previous?.sampleCount ?? 0
  let event = previous?.eventCount ?? 0
  while (sample < sampleCount || event < eventCount) {
    const nextSample = Math.min(sample+CHUNK_SIZE,sampleCount)
    const nextEvent = Math.min(event+CHUNK_SIZE,eventCount)
    chunks.add({samples:samples.slice(sample,nextSample),events:events.slice(event,nextEvent)},chunk++)
    sample = nextSample
    event = nextEvent
  }
  if (!previous) store.put(ride,'route')
  if (!previous || chunk !== previous.chunks)
    store.put({startedAt:ride.startedAt,routeKey:ride.routeKey,sampleCount,eventCount,chunks:chunk},'checkpoint')
}

async function migrate(db) {
  const migrated = await transaction(db,'readwrite',(store,chunks,read,done) => {
    read(store.get('migrated'),alreadyMigrated => {
      if (alreadyMigrated) return
      const value = localStorage.getItem(LEGACY_KEY)
      if (value !== null) {
        const state = JSON.parse(value)
        if (!state || !Array.isArray(state.traces) || !('checkpoint' in state) || !('latest' in state))
          throw Error('Saved ride data is invalid.')
        if (state.checkpoint) {
          if (!Array.isArray(state.checkpoint.samples) || !Array.isArray(state.checkpoint.events))
            throw Error('Saved ride checkpoint is invalid.')
          appendCheckpoint(store,chunks,null,state.checkpoint,state.checkpoint.samples.length,state.checkpoint.events.length)
        }
        if (state.latest) store.put(state.latest,'latest')
        store.put(state.traces,'traces')
      }
      store.put(true,'migrated')
      done(value !== null)
    })
  })
  if (migrated) {
    try {
      localStorage.removeItem(LEGACY_KEY)
    } catch (error) {
      console.warn('Could not remove the migrated local ride data.',error)
    }
  }
}

export async function loadRideState() {
  const db = await open()
  const state = {checkpoint:null,latest:null,traces:[]}
  return transaction(db,'readonly',(store,chunks,read,done) => {
    read(store.get('route'),ride => {
      if (!ride) return
      read(chunks.getAll(),records => {
        state.checkpoint = {...ride,
          samples:records.flatMap(chunk => chunk.samples),events:records.flatMap(chunk => chunk.events)}
      })
    })
    read(store.get('latest'),latest => { state.latest = latest ?? null })
    read(store.get('traces'),traces => { state.traces = traces ?? [] })
    done(state)
  })
}

export async function saveCheckpoint(activity) {
  // The recorder only appends; freeze the boundaries before waiting for storage.
  const sampleCount = activity.samples.length, eventCount = activity.events.length
  if (sampleCount > MAX_SAMPLES) throw Error('Ride recording limit reached.')
  const db = await open()
  return transaction(db,'readwrite',(store,chunks,read) => {
    read(store.get('checkpoint'),previous => {
      if (previous && (previous.startedAt !== activity.startedAt || previous.routeKey !== activity.routeKey ||
          previous.sampleCount > sampleCount || previous.eventCount > eventCount)) {
        clearCheckpoint(store,chunks)
        previous = null
      }
      appendCheckpoint(store,chunks,previous,activity,sampleCount,eventCount)
    })
  })
}

export async function discardCheckpoint() {
  const db = await open()
  return transaction(db,'readwrite',clearCheckpoint)
}

export async function finishRide(activity,completed) {
  if (activity.samples.length > MAX_SAMPLES) throw Error('Ride recording limit reached.')
  const db = await open()
  return transaction(db,'readwrite',(store,chunks,read) => {
    clearCheckpoint(store,chunks)
    store.put(activity,'latest')
    if (completed) {
      const samples = activity.samples
      const count = Math.min(samples.length,MAX_TRACE_SAMPLES)
      const trace = Array.from({length:count},(_,i) => {
        const {elapsedSeconds,distanceMeters} = samples[Math.round(i*(samples.length-1)/Math.max(1,count-1))]
        return {elapsedSeconds,distanceMeters}
      })
      read(store.get('traces'),traces => {
        const updated = (traces ?? []).filter(item => item.routeKey !== activity.routeKey)
        updated.push({routeKey:activity.routeKey,trace})
        store.put(updated.slice(-MAX_TRACES),'traces')
      })
    }
  })
}

export async function readLastCompletedTrace(routeKey) {
  const db = await open()
  return transaction(db,'readonly',(store,_chunks,read,done) => {
    read(store.get('traces'),traces => done(traces?.find(item => item.routeKey === routeKey)?.trace ?? null))
  })
}
