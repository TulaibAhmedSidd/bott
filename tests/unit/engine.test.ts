/**
 * End-to-end engine tests: real Mongo (in-memory) + a fake Binance that behaves like the real one
 * where it matters for money: fee taken from the bought coin, step-size truncation,
 * "insufficient balance" when selling more than you own, stop orders locking coins.
 */
import { test, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { MongoMemoryServer } from 'mongodb-memory-server'
import mongoose from 'mongoose'

class InsufficientFunds extends Error {}
class OrderNotFound extends Error {}

class FakeBinance {
  price = 600
  balances: Record<string, { free: number; used: number }> = { USDT: { free: 1000, used: 0 }, BNB: { free: 0, used: 0 } }
  orders: Record<string, any> = {}
  seq = 1
  calls: string[] = []
  markets = { 'BNB/USDT': { limits: { cost: { min: 5 } } } }

  amountToPrecision(_s: string, q: number) { return (Math.floor(q * 1000 + 1e-9) / 1000).toFixed(3) }
  priceToPrecision(_s: string, p: number) { return p.toFixed(2) }
  async fetchTicker() { return { last: this.price, bid: this.price * 0.9999, ask: this.price * 1.0001 } }
  async fetchOHLCV(_s: string, _tf: string, _since?: number, limit = 100) {
    const tf = 60_000
    const end = Math.floor(Date.now() / tf) * tf
    const out = []
    for (let i = limit; i >= 0; i--) {
      const p = this.price * (1 - i * 0.0001) // gently rising → DAILY_PCT says buy
      out.push([end - i * tf, p, p * 1.001, p * 0.999, p, 5])
    }
    return out
  }
  async fetchBalance() {
    const free: any = {}, used: any = {}, total: any = {}
    for (const [k, v] of Object.entries(this.balances)) { free[k] = v.free; used[k] = v.used; total[k] = v.free + v.used }
    return { free, used, total }
  }
  private save(o: any) { this.orders[o.id] = o; return o }
  async createMarketBuyOrderWithCost(symbol: string, cost: number, params: any) {
    this.calls.push('buy')
    if (this.balances.USDT.free < cost) throw new InsufficientFunds('Account has insufficient balance')
    const filled = Math.floor((cost / this.price) * 1000) / 1000
    const fee = filled * 0.001 // Binance takes the fee from the coin you buy
    this.balances.USDT.free -= filled * this.price
    this.balances.BNB.free += filled - fee
    return this.save({ id: String(this.seq++), clientOrderId: params.newClientOrderId, symbol, side: 'buy', status: 'closed',
      filled, average: this.price, cost: filled * this.price, fees: [{ currency: 'BNB', cost: fee }] })
  }
  async createMarketSellOrder(symbol: string, qty: number, params: any) {
    this.calls.push('sell')
    if (qty > this.balances.BNB.free + 1e-12) throw new InsufficientFunds('Account has insufficient balance for requested action.')
    const proceeds = qty * this.price
    this.balances.BNB.free -= qty
    this.balances.USDT.free += proceeds * 0.999
    return this.save({ id: String(this.seq++), clientOrderId: params.newClientOrderId, symbol, side: 'sell', status: 'closed',
      filled: qty, average: this.price, cost: proceeds, fees: [{ currency: 'USDT', cost: proceeds * 0.001 }] })
  }
  async createOrder(symbol: string, _type: string, _side: string, qty: number, price: number, params: any) {
    this.calls.push('stop')
    if (qty > this.balances.BNB.free + 1e-12) throw new InsufficientFunds('insufficient')
    this.balances.BNB.free -= qty
    this.balances.BNB.used += qty
    return this.save({ id: String(this.seq++), clientOrderId: params.newClientOrderId, symbol, side: 'sell', status: 'open',
      amount: qty, price, stopPrice: params.stopLossPrice, filled: 0 })
  }
  async cancelOrder(id: string) {
    const o = this.orders[id]
    if (!o || o.status !== 'open') throw new OrderNotFound('Unknown order sent.')
    o.status = 'canceled'
    this.balances.BNB.used -= o.amount
    this.balances.BNB.free += o.amount
    return o
  }
  async fetchOrder(id: string | undefined, _s: string, params: any = {}) {
    const o = id ? this.orders[id] : Object.values(this.orders).find((x: any) => x.clientOrderId === params.origClientOrderId)
    if (!o) throw new OrderNotFound('Order does not exist.')
    return o
  }
  /** Simulates the exchange stop triggering while the bot is down. */
  triggerStop(id: string) {
    const o = this.orders[id]
    o.status = 'closed'; o.filled = o.amount; o.average = o.price; o.cost = o.amount * o.price
    o.fees = [{ currency: 'USDT', cost: o.cost * 0.001 }]
    this.balances.BNB.used -= o.amount
    this.balances.USDT.free += o.cost * 0.999
  }
}

let mongo: MongoMemoryServer
let engine: typeof import('../../app/bot/engine')
let BotState: any
let Trade: any
let ex: FakeBinance

before(async () => {
  mongo = await MongoMemoryServer.create()
  process.env.MONGO_URI = mongo.getUri()
  process.env.EXCHANGE_STOP = 'true'
  await mongoose.connect(mongo.getUri())
  const exchange = await import('../../app/bot/exchange')
  ex = new FakeBinance()
  exchange.setExchangeForTests('TESTNET', ex)
  exchange.setExchangeForTests('LIVE', ex)
  engine = await import('../../app/bot/engine')
  BotState = (await import('../../app/models/BotState')).default
  Trade = (await import('../../app/models/Trade')).default
})

after(async () => {
  await mongoose.disconnect()
  await mongo.stop()
})

beforeEach(async () => {
  await BotState.deleteMany({})
  await Trade.deleteMany({})
  const fresh = new FakeBinance()
  Object.assign(ex, fresh)
  delete process.env.ALLOW_LIVE_TRADING
})

const newBot = (extra: any = {}) => BotState.create({
  symbol: 'BNB/USDT', mode: 'TESTNET', status: 'IDLE', isRunning: true, strategy: 'DAILY_PCT',
  tradeUSDT: 20, targetPct: 1, stopLossPct: 0.5, dailyTargetUSDT: 10, dailyMaxLossUSDT: 5, ...extra,
})
const get = () => BotState.findOne({ symbol: 'BNB/USDT' })

test('buys, places a Binance safety stop, then sells at target with fee-correct quantity and PnL', async () => {
  await newBot()
  await engine.engineTick('BNB/USDT')
  let s = await get()
  assert.equal(s.status, 'HOLDING')
  assert.ok(s.quantity < 0.033 && s.quantity > 0.0329, `qty after fee ${s.quantity}`) // 0.033 bought − 0.1% fee
  assert.ok(s.safetyStopOrderId, 'exchange stop placed')
  assert.ok(Math.abs(s.safetyStopPrice - 600 * (1 - 0.01)) < 0.01)

  ex.price = 606.5 // +1.08%
  await engine.engineTick('BNB/USDT')
  s = await get()
  assert.equal(s.status, 'IDLE', s.lastError)
  const sell = await Trade.findOne({ side: 'SELL' })
  assert.equal(sell.reason, 'TARGET')
  // 0.032967 BNB truncated to 0.032; gross ≈ +1.08% on what was sold, minus both fees, minus the unsold dust cost
  assert.ok(sell.pnl < 0.2 && sell.pnl > -0.5, `pnl ${sell.pnl}`)
  assert.ok(ex.calls.includes('sell'))
  assert.equal(ex.balances.BNB.used, 0, 'stop order cancelled before selling')
})

test('stop loss works even though the fee was taken from the coin (old bug)', async () => {
  await newBot()
  await engine.engineTick('BNB/USDT')
  ex.price = 596 // −0.67% → below the 0.5% stop
  await engine.engineTick('BNB/USDT')
  const s = await get()
  assert.equal(s.status, 'IDLE', s.lastError)
  const sell = await Trade.findOne({ side: 'SELL' })
  assert.equal(sell.reason, 'STOP_LOSS')
  assert.ok(sell.pnl < 0)
  assert.ok(s.dailyPnL < 0)
})

test('exchange stop that filled while the bot was down is recorded', async () => {
  await newBot()
  await engine.engineTick('BNB/USDT')
  let s = await get()
  ex.triggerStop(s.safetyStopOrderId)
  ex.price = 590
  // Either the periodic stop check sees it, or the bot's own stop tries to sell, fails to cancel and finds the fill.
  await engine.engineTick('BNB/USDT')
  s = await get()
  assert.equal(s.status, 'IDLE', s.lastError)
  const sell = await Trade.findOne({ side: 'SELL' })
  assert.equal(sell.reason, 'EXCHANGE_STOP')
})

test('manual SELL_NOW command sells on the bot account', async () => {
  await newBot()
  await engine.engineTick('BNB/USDT')
  await BotState.updateOne({ symbol: 'BNB/USDT' }, { $set: { command: 'SELL_NOW' } })
  await engine.engineTick('BNB/USDT')
  const s = await get()
  assert.equal(s.status, 'IDLE')
  assert.equal(s.command, null)
  assert.equal((await Trade.findOne({ side: 'SELL' })).reason, 'MANUAL')
})

test('crash recovery: BUYING with a filled order → HOLDING; unknown order → IDLE', async () => {
  const o = await ex.createMarketBuyOrderWithCost('BNB/USDT', 20, { newClientOrderId: 'rb_buy_crash' })
  await newBot({ status: 'BUYING', pendingClientOrderId: 'rb_buy_crash', isRunning: false })
  await engine.engineTick('BNB/USDT')
  let s = await get()
  assert.equal(s.status, 'HOLDING')
  assert.ok(Math.abs(s.entryPrice - o.average) < 1e-9)
  assert.equal(await Trade.countDocuments({ side: 'BUY' }), 1)

  await BotState.deleteMany({})
  await newBot({ status: 'BUYING', pendingClientOrderId: 'never_sent', isRunning: false })
  await engine.engineTick('BNB/USDT')
  s = await get()
  assert.equal(s.status, 'IDLE')
})

test('LIVE bot does not trade unless ALLOW_LIVE_TRADING=true', async () => {
  await newBot({ mode: 'LIVE' })
  await engine.engineTick('BNB/USDT')
  const s = await get()
  assert.equal(s.status, 'IDLE')
  assert.match(s.indicatorValue, /Risk BLOCK/)
  assert.ok(!ex.calls.includes('buy'))
})

test('daily loss limit pauses new buys', async () => {
  // worst case of one trade = 20 × (0.5% + 0.2% fees) = 0.14 USDT, so a 0.2 limit allows the first trade
  await newBot({ dailyMaxLossUSDT: 0.2, stopLossPct: 0.5 })
  await engine.engineTick('BNB/USDT')
  ex.price = 590
  await engine.engineTick('BNB/USDT')
  let s = await get()
  assert.equal(s.pausedReason, 'DAILY_LOSS')
  ex.calls = []
  ex.price = 600
  await engine.engineTick('BNB/USDT')
  s = await get()
  assert.equal(s.status, 'IDLE')
  assert.ok(!ex.calls.includes('buy'))
})

test('risk manager refuses a trade that could break the daily loss limit', async () => {
  await newBot({ dailyMaxLossUSDT: 0.1 })
  await engine.engineTick('BNB/USDT')
  const s = await get()
  assert.equal(s.status, 'IDLE')
  assert.match(s.indicatorValue, /loss limit/)
  assert.ok(!ex.calls.includes('buy'))
})

test('another engine holding the lease means this one does nothing', async () => {
  await newBot({ lockOwner: 'other-host:1', lockUntil: new Date(Date.now() + 60_000) })
  const delay = await engine.engineTick('BNB/USDT')
  assert.equal(delay, 15_000)
  assert.equal(ex.calls.length, 0)
})

test('stopped bot with an open position still exits at stop-loss', async () => {
  await newBot()
  await engine.engineTick('BNB/USDT')
  await BotState.updateOne({ symbol: 'BNB/USDT' }, { $set: { isRunning: false } })
  ex.price = 590
  await engine.engineTick('BNB/USDT')
  const s = await get()
  assert.equal(s.status, 'IDLE')
  assert.equal((await Trade.findOne({ side: 'SELL' })).reason, 'STOP_LOSS')
  // and it does not buy again
  ex.calls = []
  await engine.engineTick('BNB/USDT')
  assert.ok(!ex.calls.includes('buy'))
})
