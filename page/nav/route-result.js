// Pure helpers for interpreting GET_ROUTE results on the watch (no @zos imports -> unit-testable).

export const ERROR_TEXT = {
  NO_DESTINATION: 'Set a destination in the Zepp app',
  NO_ROUTE: 'No route found',
  NETWORK: 'No connection (phone)',
  INTERNAL: 'Route error (phone app)',
  APP: 'Watch app error',
}

// Maps a side-service response to { route } or { error: displayText }.
// A missing/empty response (e.g. ZML resolving with nothing on timeout) counts as NETWORK.
export function interpretRouteResponse(res) {
  if (res && res.ok && res.route && Array.isArray(res.route.points)) return { route: res.route }
  if (!res || typeof res !== 'object') return { error: ERROR_TEXT.NETWORK }
  const code = res.error
  if (!code || code === 'UNKNOWN') return { error: ERROR_TEXT.NETWORK }
  return { error: ERROR_TEXT[code] || 'Error: ' + String(code) }
}
