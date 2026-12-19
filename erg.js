export const ERG_FRESHNESS_MS = 3000
export const ERG_MIN_CADENCE = 50
export const ERG_RAMP_WATTS = 25

// All timestamps must use the same monotonic clock as `now`.
export class ErgController {
  constructor(trainer, {now = () => performance.now(), onChange = () => {}} = {}) {
    this.trainer = trainer
    this.now = now
    this.onChange = onChange
    this.state = {phase:'off', armed:false, ceiling:null, watts:null, release:'unneeded', message:'ERG is off.'}
    this.input = null
    this.control = null
    this.busy = false
    this.disconnected = false
    this.disposed = false
    this.generation = 0
    this.revision = 0
    this.lastPowerAt = null
    this.timer = setInterval(() => this.tick(),250)
  }

  snapshot() { return {...this.state} }

  set(change) {
    Object.assign(this.state,change)
    this.onChange(this.snapshot())
  }

  update(input) {
    if (this.disposed || this.disconnected) return
    const changed = this.input && (input.rideId !== this.input.rideId ||
      input.skipSequence !== this.input.skipSequence)
    this.input = input
    this.revision++
    if (this.state.armed && changed) this.disengage('Workout changed or skipped.')
    else this.tick()
  }

  validate(ceiling = this.state.ceiling) {
    const now = this.now(), input = this.input
    const fresh = at => Number.isFinite(at) && now >= at && now-at < ERG_FRESHNESS_MS
    if (!Number.isFinite(now) || (this.lastPowerAt !== null && now < this.lastPowerAt))
      throw new ErgValidationError('Monotonic clock is unavailable.')
    if (!Number.isInteger(ceiling) || ceiling < 50 || ceiling > 600)
      throw new ErgValidationError('Choose a power ceiling between 50 and 600 W.')
    if (!input || input.lifecycle !== 'running' || !fresh(input.at))
      throw new ErgValidationError('A running workout with fresh updates is required.')
    if (input.rideId == null || !Number.isInteger(input.skipSequence) || input.skipSequence < 0)
      throw new ErgValidationError('Workout identity or skip sequence is invalid.')
    if (!input.cadence || !fresh(input.cadence.at) ||
        !Number.isFinite(input.cadence.value) || input.cadence.value < ERG_MIN_CADENCE || input.cadence.value > 250)
      throw new ErgValidationError('Fresh cadence of at least 50 rpm is required.')
    if (!input.power || !fresh(input.power.at) ||
        !Number.isFinite(input.power.value) || input.power.value < 0 || input.power.value > 3000)
      throw new ErgValidationError('Fresh trainer power is required.')
    if (!Number.isFinite(input.targetWatts) || input.targetWatts < 0 || input.targetWatts > ceiling)
      throw new ErgValidationError('Workout target must be within the rider ceiling.')
    return input.targetWatts
  }

  arm(ceiling, consent) {
    if (this.disposed || this.disconnected || this.busy || this.state.armed || this.state.phase === 'fault')
      throw Error('ERG cannot be enabled on this controller.')
    if (consent !== true) throw Error('Explicit trainer control consent is required.')
    this.validate(ceiling)
    this.generation++
    this.lastPowerAt = null
    this.set({phase:'arming', armed:true, ceiling, watts:null, release:'unneeded',
      message:'Requesting trainer control.'})
    void this.run()
  }

  tick() {
    if (!this.state.armed || this.disposed || this.disconnected) return
    try { this.validate() }
    catch (error) { this.disengage(error.message); return }
    void this.run()
  }

  disengage(reason = 'ERG disengaged.') {
    if (!this.state.armed && this.state.phase !== 'arming') return
    this.generation++
    this.control?.cancelQueued()
    this.set({armed:false, phase:'releasing', release:'pending',
      message:`${reason} Waiting for flat simulation confirmation; resistance may remain.`})
    void this.run()
  }

  disconnect(reason = 'Trainer disconnected.') {
    if (this.disconnected) return
    this.disconnected = true
    this.generation++
    this.control?.cancelQueued()
    const uncertain = this.busy || this.control || this.state.release !== 'unneeded'
    this.set({armed:false, phase:'fault', watts:null,
      release:uncertain ? 'unconfirmed' : 'unneeded',
      message:`${reason} Trainer resistance state is unknown.`})
    clearInterval(this.timer)
  }

  dispose() {
    if (this.disposed) return
    this.disengage('Leaving workout.')
    this.disposed = true
    clearInterval(this.timer)
  }

  async run() {
    if (this.busy || this.disconnected) return
    this.busy = true
    const revision = this.revision
    try {
      if (this.state.armed && !this.control) {
        this.validate()
        this.control = await this.trainer.control()
      }
      if (this.disconnected) return
      if (this.state.armed) {
        const target = this.validate()
        const {min, max, step} = this.control.powerRange || {}
        if (![min,max,step].every(Number.isInteger) || min < 0 || max < min || step < 1 ||
            min > 50 || max < 50 || step > ERG_RAMP_WATTS)
          throw new ErgValidationError('Trainer power range cannot support the safe ERG ramp.')
        if (target < min || target > max)
          throw new ErgValidationError('Workout target is outside the trainer power range.')
        const previous = this.state.watts
        const now = this.now()
        const limited = previous === null ? Math.min(50,target) :
          target < previous ? target :
            now-this.lastPowerAt >= 1000 ? Math.min(target,previous+ERG_RAMP_WATTS) : previous
        const next = min + Math.floor((limited-min)/step)*step
        if (next !== previous) {
          const generation = this.generation
          await this.control.setPower(next,this.state.ceiling)
          if (this.disconnected) return
          if (generation === this.generation && this.state.armed) {
            this.lastPowerAt = this.now()
            this.set({watts:next, release:'unconfirmed'})
          }
        }
        if (this.state.armed) {
          this.validate()
          this.set({phase:'active', message:'ERG is active.'})
        }
      }
    } catch (error) {
      if (this.disconnected) return
      // Validation errors after acquiring control can still be released. A
      // rejected control procedure has an ambiguous outcome and must not retry.
      if (this.control && error instanceof ErgValidationError) {
        this.disengage(error.message)
      } else {
        this.generation++
        this.control?.cancelQueued()
        this.set({armed:false, phase:'fault', watts:null, release:'unconfirmed',
          message:`${error.message || String(error)} Trainer resistance state is unknown.`})
      }
    } finally {
      if (!this.disconnected && !this.state.armed && this.state.phase === 'releasing') {
        if (this.control) {
          try {
            await this.control.setGrade(0)
            if (!this.disconnected)
              this.set({phase:'off', watts:null, release:'acknowledged',
                message:'Flat simulation acknowledged. Resistance may remain; enable ERG again explicitly.'})
          } catch (error) {
            if (!this.disconnected)
              this.set({phase:'fault', watts:null, release:'unconfirmed',
                message:`${error.message || String(error)} Flat simulation is unconfirmed; resistance may remain.`})
          }
        } else {
          this.set({phase:'off', watts:null, release:'unneeded', message:'ERG is off.'})
        }
      }
      this.busy = false
      if (this.state.armed && this.revision !== revision) this.tick()
    }
  }
}

class ErgValidationError extends Error {}
