import { test } from 'node:test'
import assert from 'node:assert/strict'
import { runTimeMachine } from '../../app/bot/timemachine'

function makeCandles(days: number, driftPerBar: number, seed = 1) {
  let a = seed
  const rnd = () => ((a = (a * 1664525 + 1013904223) % 4294967296) / 4294967296)
  const tf = 15 * 60_000
  const start = Date.UTC(2026, 9, 1)
  const out: number[][] = []
  let price = 100
  for (let i = 0; i < (days * 86_400_000) / tf; i++) {
    const o = price
    const c = o * (1 + driftPerBar + (rnd() - 0.5) * 0.004)
    const h = Math.max(o, c) * (1 + rnd() * 0.0015)
    const l = Math.min(o, c) * (1 - rnd() * 0.0015)
    out.push([start + i * tf, o, h, l, c, 10])
    price = c
  }
  return out
}

const params = { timeframe: '15m', targetPct: 1, stopPct: 1, feePct: 0.1, horizonBars: 16, replays: 2000 }

test('same seed gives the same numbers', () => {
  const candles = makeCandles(20, 0)
  const last = candles[candles.length - 1]
  const a = runTimeMachine({ ...params, candles, entryPrice: last[4], entryTs: last[0] })
  const b = runTimeMachine({ ...params, candles, entryPrice: last[4], entryTs: last[0] })
  assert.equal(a.ok, true)
  assert.deepEqual(a, b)
  assert.ok(Math.abs(a.targetFirst + a.stopFirst + a.neither - 100) < 0.2)
})

test('an up-trending history leans toward the target, a down-trend toward the stop', () => {
  const up = makeCandles(20, 0.0008)
  const down = makeCandles(20, -0.0008)
  const u = runTimeMachine({ ...params, candles: up, entryPrice: up.at(-1)![4], entryTs: up.at(-1)![0] })
  const d = runTimeMachine({ ...params, candles: down, entryPrice: down.at(-1)![4], entryTs: down.at(-1)![0] })
  assert.ok(u.targetFirst > u.stopFirst, `up: ${u.targetFirst} vs ${u.stopFirst}`)
  assert.ok(d.stopFirst > d.targetFirst, `down: ${d.targetFirst} vs ${d.stopFirst}`)
  assert.ok(u.edge > 0 && d.edge < 0)
  assert.ok(u.history.trades >= 15)
})

test('refuses with too little history', () => {
  const c = makeCandles(2, 0)
  const r = runTimeMachine({ ...params, candles: c, entryPrice: 100, entryTs: c.at(-1)![0] })
  assert.equal(r.ok, false)
})
