export const garageKey = 'velo-utah:garage'

export const garageChoices = {
  frame:['endurance','aero'],
  wheels:['shallow','deep'],
  pattern:['solid','stripe','gradient'],
  skin:['light','medium','deep']
}

export const garageDefaults = Object.freeze({
  frame:'endurance', paint:'#2e8591', wheels:'shallow', tape:'#202936',
  jersey:'#f45c30', bib:'#202936', pattern:'stripe', helmet:'#e9eef2',
  skin:'medium', socks:'#e9eef2', shoes:'#303946'
})

export function normalizeGarage(value) {
  return Object.fromEntries(Object.entries(garageDefaults).map(([key,fallback]) => {
    const option = value?.[key]
    const valid = Object.hasOwn(garageChoices,key) ? garageChoices[key].includes(option)
      : typeof option === 'string' && /^#[\da-f]{6}$/i.test(option)
    return [key,valid ? option.toLowerCase() : fallback]
  }))
}

export function createGarage(storage) {
  const raw = storage.getItem(garageKey)
  let saved
  try {
    saved = normalizeGarage(raw === null ? null : JSON.parse(raw))
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error
    saved = normalizeGarage(null)
  }
  let draft = {...saved}
  return {
    get draft() { return {...draft} },
    edit(changes) { draft = normalizeGarage({...draft,...changes}) },
    reset() { draft = {...garageDefaults} },
    cancel() { draft = {...saved} },
    save() {
      storage.setItem(garageKey,JSON.stringify(draft))
      saved = {...draft}
    }
  }
}
