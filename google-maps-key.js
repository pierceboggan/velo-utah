const keyName = 'velo-utah:google-maps-key'

export function googleKey() {
  return localStorage.getItem(keyName) || import.meta.env.VITE_GOOGLE_MAPS_API_KEY || ''
}

export function saveGoogleKey(value) {
  if (value) localStorage.setItem(keyName,value)
  else localStorage.removeItem(keyName)
}
