// Thin wrapper over the Zepp side-service global `fetch`.
// Zepp's side fetch takes a single options object `{ url, method, headers }` (this is how
// @zeppos/zml calls it too) and resolves to `{ status, body }` where body may be a string
// or an already-parsed object.
const UA = 'ZNav-ZeppOS/0.1'

export async function fetchJson(url) {
  const res = await fetch({
    url,
    method: 'GET',
    headers: { 'User-Agent': UA, Accept: 'application/json' },
  })
  if (res && typeof res.status === 'number' && res.status >= 400) throw new Error('HTTP ' + res.status)
  let body = res ? res.body : undefined
  if ((body === undefined || body === null) && res && typeof res.json === 'function') {
    body = await res.json()
  }
  if (typeof body === 'string') body = JSON.parse(body)
  return body
}
