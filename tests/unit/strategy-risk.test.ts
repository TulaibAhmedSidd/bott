import { test } from 'node:test'
import assert from 'node:assert/strict'
import { shouldSell, minTargetPct } from '../../app/bot/strategy'
import { checkEntry } from '../../app/bot/risk'
import { closedCandles, timeframeToMs } from '../../app/bot/exchange'

const FEE = 0.1

test('take profit and stop loss', () => {
  assert.equal(shouldSell(100, 101.0, 1, 0.5, 101, 'BOLLINGER_RSI_EMA', FEE), 'TARGET')
  assert.equal(shouldSell(100, 99.5, 1, 0.5, 100, 'BOLLINGER_RSI_EMA', FEE), 'STOP_LOSS')
  assert.equal(shouldSell(100, 100.2, 1, 0.5, 100.2, 'BOLLINGER_RSI_EMA', FEE), null)
})

test('breakeven stop never exits below the fee cost', () => {
  // peak +0.5% (>= 0.2 fees + 0.25), now +0.24% → exits, still covers the 0.2% round trip
  assert.equal(shouldSell(100, 100.24, 1, 0.5, 100.5, 'BOLLINGER_RSI_EMA', FEE), 'BREAKEVEN_STOP')
  // old bug: peak +0.35%, now +0.1% used to exit at a real loss — now it must hold
  assert.equal(shouldSell(100, 100.1, 1, 0.5, 100.35, 'BOLLINGER_RSI_EMA', FEE), null)
})

test('trailing stop only fires above fees', () => {
  // peak +0.6%, pulled back 0.15% to ~+0.45% → trailing exit with profit after fees
  assert.equal(shouldSell(100, 100.449, 1, 0.5, 100.6, 'BOLLINGER_RSI_EMA', FEE), 'TRAILING_STOP')
})

test('compounder locks +3% after +6%', () => {
  assert.equal(shouldSell(100, 102.9, 10, 20, 106.1, 'AUTO_COMPOUND_10PCT', FEE), 'TRAILING_PROFIT_LOCK')
  assert.equal(shouldSell(100, 79.9, 10, 20, 100, 'AUTO_COMPOUND_10PCT', FEE), 'STOP_LOSS')
})

test('Kronos trades only use target / stop', () => {
  assert.equal(shouldSell(100, 100.3, 1.2, 0.8, 101, 'KRONOS_AI', FEE), null)
})

test('minimum target covers fees', () => {
  assert.equal(minTargetPct(0.1), 0.3)
})

const base = {
  mode: 'TESTNET' as const, tradeUSDT: 20, targetPct: 1.2, stopLossPct: 0.8, feePct: FEE,
  freeQuote: 100, minNotional: 5, dailyPnL: 0, tradesToday: 0,
}

test('risk: normal trade passes', () => {
  const v = checkEntry(base)
  assert.equal(v.pass, true, v.reasons.join())
  assert.equal(v.sizedUSDT, 20)
})

test('risk: LIVE is blocked unless ALLOW_LIVE_TRADING=true', () => {
  delete process.env.ALLOW_LIVE_TRADING
  assert.equal(checkEntry({ ...base, mode: 'LIVE' }).pass, false)
  process.env.ALLOW_LIVE_TRADING = 'true'
  assert.equal(checkEntry({ ...base, mode: 'LIVE' }).pass, true)
  delete process.env.ALLOW_LIVE_TRADING
})

test('risk: sizes the trade so the stop loses at most maxLossPerTradeUSDT', () => {
  const v = checkEntry({ ...base, tradeUSDT: 100, maxLossPerTradeUSDT: 0.5 })
  // loss fraction = (0.8 + 0.2)% = 1% → $50 max size
  assert.equal(v.sizedUSDT, 50)
  assert.ok(v.maxLossUSDT <= 0.5)
})

test('risk: blocks when money or limits are not there', () => {
  assert.equal(checkEntry({ ...base, freeQuote: 10 }).pass, false)
  assert.equal(checkEntry({ ...base, dailyPnL: -5, dailyMaxLossUSDT: 5 }).pass, false)
  assert.equal(checkEntry({ ...base, dailyPnL: -4.9, dailyMaxLossUSDT: 5 }).pass, false) // this trade could break it
  assert.equal(checkEntry({ ...base, tradesToday: 3, maxTrades: 3 }).pass, false)
  assert.equal(checkEntry({ ...base, targetPct: 0.15 }).pass, false)
  assert.equal(checkEntry({ ...base, tradeUSDT: 4 }).pass, false)
})

test('closedCandles drops the still-forming candle', () => {
  const now = Date.UTC(2026, 0, 1, 12, 7, 30)
  const tf = timeframeToMs('1m')
  const c = [[now - 3 * tf - 30_000, 1, 1, 1, 1, 1], [now - 2 * tf - 30_000, 1, 1, 1, 1, 1], [now - tf - 30_000, 1, 1, 1, 1, 1], [now - 30_000, 1, 1, 1, 1, 1]]
  assert.equal(closedCandles(c, '1m', now).length, 3)
})
