import test from 'node:test'
import assert from 'node:assert/strict'
import { interpretRouteResponse, ERROR_TEXT } from '../page/nav/route-result.js'

test('interpretRouteResponse maps responses to route or display text', () => {
  const route = { points: [[0, 0], [0, 1]], steps: [] }
  assert.deepEqual(interpretRouteResponse({ ok: true, route }), { route })
  assert.equal(interpretRouteResponse(undefined).error, ERROR_TEXT.NETWORK)
  assert.equal(interpretRouteResponse(null).error, ERROR_TEXT.NETWORK)
  assert.equal(interpretRouteResponse({}).error, ERROR_TEXT.NETWORK)
  assert.equal(interpretRouteResponse({ ok: false, error: 'UNKNOWN' }).error, ERROR_TEXT.NETWORK)
  assert.equal(interpretRouteResponse({ ok: false, error: 'NO_ROUTE' }).error, ERROR_TEXT.NO_ROUTE)
  assert.equal(interpretRouteResponse({ ok: false, error: 'NO_DESTINATION' }).error, ERROR_TEXT.NO_DESTINATION)
  assert.equal(interpretRouteResponse({ ok: false, error: 'INTERNAL' }).error, ERROR_TEXT.INTERNAL)
  assert.equal(interpretRouteResponse({ ok: false, error: 'BAD_REQUEST' }).error, 'Error: BAD_REQUEST')
  assert.equal(interpretRouteResponse({ ok: true, route: {} }).error, ERROR_TEXT.NETWORK)
})
