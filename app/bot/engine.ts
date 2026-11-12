/**
 * Trading engine — the ONLY code that places orders.
 *
 * Runs either in the standalone worker (`npm run worker`) or inside the Next.js server on Render
 * (ENGINE_IN_WEB=true, see instrumentation.ts). A Mongo lease per symbol guarantees that only one
 * engine process trades a symbol, even if both are running.
 *
 * Per symbol state machine:  IDLE → BUYING → HOLDING → SELLING → IDLE
 * BUYING/SELLING are written to the DB *before* the order is sent, with a clientOrderId, so a crash
 * or timeout is reconciled against Binance on the next tick instead of buying twice or losing a position.
 */
import os from 'os'
import BotState, { IBotState } from '@/app/models/BotState'
import Trade from '@/app/models/Trade'
import EngineHeartbeat from '@/app/models/EngineHeartbeat'
import connectDB from '@/app/mongodb'
import {
  getExchange,
  formatOrderAmount,
  formatPrice,
  minNotional,
  splitSymbol,
  closedCandles,
  timeframeToMs,
  orderFees,
  newClientOrderId,
  isOrderNotFound,
  FEE_PCT,
} from './exchange'
import { shouldBuy, shouldSell, getStrategyValue, defaultTimeframe, loopDelayMs } from './strategy'
import { checkEntry, MAX_TRADE_USDT } from './risk'
import { kronosForecast, kronosSaysBuy, KronosForecast } from './kronos'
import { runTimeMachine, getHistoryCached } from './timemachine'

export const ENGINE_OWNER = `${os.hostname()}:${process.pid}:${Math.random().toString(36).slice(2, 6)}`
// Must be longer than the slowest tick (a Kronos forecast can take up to 60 s on a small CPU)
const LEASE_MS = 120_000
const SAFETY_STOP_EXTRA_PCT = Number(process.env.SAFETY_STOP_EXTRA_PCT || 0.5)
const EXCHANGE_STOP_ENABLED = String(process.env.EXCHANGE_STOP || 'true').toLowerCase() !== 'false'
const LOSS_STREAK_COOLDOWN_MS = 15 * 60_000
const MAX_SPREAD_PCT = 0.08

const today = () => new Date().toISOString().slice(0, 10)
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const r4 = (n: number) => Math.round(n * 10000) / 10000

const lastStopCheck: Record<string, number> = {}
const lastStopAttempt: Record<string, number> = {}

const UNCERTAIN_ERRORS = ['NetworkError', 'RequestTimeout', 'ExchangeNotAvailable', 'DDoSProtection', 'RateLimitExceeded', 'OnMaintenance']
/** Network-type errors: the order MAY have reached Binance, so we must reconcile instead of assuming it failed. */
function isUncertain(err: any) {
  const name = err?.constructor?.name || err?.name || ''
  return UNCERTAIN_ERRORS.includes(name) || /timeout|ECONNRESET|ETIMEDOUT|socket hang up/i.test(String(err?.message))
}

function setError(state: IBotState, err: any) {
  const msg = String(err?.message || err).slice(0, 300)
  state.lastError = msg
  state.lastErrorAt = new Date()
  console.error(`[ENGINE ${state.symbol}] ${msg}`)
}

function defaultHoldMinutes(state: IBotState) {
  if (state.maxHoldMinutes && state.maxHoldMinutes > 0) return state.maxHoldMinutes
  if (state.strategy === 'KRONOS_AI') return 120
  return 0
}

function needsEngine(s: IBotState) {
  return !!s.isRunning || ['BUYING', 'HOLDING', 'SELLING'].includes(s.status) || !!s.command
}

// ---------------------------------------------------------------- lease

async function acquireLease(symbol: string) {
  const now = new Date()
  return BotState.findOneAndUpdate(
    { symbol, $or: [{ lockOwner: ENGINE_OWNER }, { lockUntil: null }, { lockUntil: { $lt: now } }] },
    { $set: { lockOwner: ENGINE_OWNER, lockUntil: new Date(now.getTime() + LEASE_MS) } },
    { new: true }
  )
}

async function releaseLease(symbol: string) {
  await BotState.updateOne({ symbol, lockOwner: ENGINE_OWNER }, { $set: { lockOwner: null, lockUntil: null } })
}

// ---------------------------------------------------------------- daily limits

function dailyReset(state: IBotState) {
  const d = today()
  if (state.lastReset !== d) {
    state.dailyPnL = 0
    state.dailyFees = 0
    state.tradeCount = 0
    state.consecutiveLosses = 0
    state.lastReset = d
  }
  if (state.pausedDay && state.pausedDay !== d) {
    state.pausedReason = null
    state.pausedDay = null
  }
}

function applyDailyLimits(state: IBotState) {
  const d = today()
  if (state.dailyTargetUSDT && state.dailyPnL >= state.dailyTargetUSDT) {
    state.pausedReason = 'DAILY_TARGET'
    state.pausedDay = d
  } else if (state.dailyMaxLossUSDT && state.dailyPnL <= -state.dailyMaxLossUSDT) {
    state.pausedReason = 'DAILY_LOSS'
    state.pausedDay = d
  } else if (state.maxTrades && state.tradeCount >= state.maxTrades) {
    state.pausedReason = 'MAX_TRADES'
    state.pausedDay = d
  }
}

// ---------------------------------------------------------------- balances

async function freeBalances(exchange: any, symbol: string) {
  const { base, quote } = splitSymbol(symbol)
  const bal = await exchange.fetchBalance()
  const free = (a: string) => Number(bal?.free?.[a] ?? bal?.[a]?.free ?? 0)
  return { base: free(base), quote: free(quote), totalQuote: Number(bal?.total?.[quote] ?? 0) }
}

// ---------------------------------------------------------------- Kronos

async function getKronos(state: IBotState, candles: number[][], timeframe: string, predLen: number): Promise<KronosForecast> {
  const lastTs = candles[candles.length - 1][0]
  const snap: any = state.kronos
  const fresh = snap && snap.lastTs === lastTs
  const recentError = snap?.error && snap.at && Date.now() - new Date(snap.at).getTime() < 60_000
  if ((fresh && !snap.error) || recentError) {
    return snap.error
      ? { ok: false, error: snap.error }
      : { ok: true, prob_target_first: snap.probTargetFirst, prob_up: snap.probUp, expected_return_pct: snap.expectedReturnPct, horizon_minutes: snap.horizonMinutes, model: snap.model }
  }

  const f = await kronosForecast({
    candles: candles.slice(-400),
    timeframeMinutes: timeframeToMs(timeframe) / 60_000,
    predLen,
    samples: 16,
    targetPct: state.targetPct || 1,
    stopPct: state.stopLossPct || 0.5,
    feePct: FEE_PCT,
  })
  state.kronos = {
    lastTs,
    at: new Date(),
    probTargetFirst: f.prob_target_first,
    probUp: f.prob_up,
    expectedReturnPct: f.expected_return_pct,
    horizonMinutes: f.horizon_minutes,
    model: f.model,
    error: f.ok ? undefined : f.error,
  }
  state.markModified('kronos')
  return f
}

// ---------------------------------------------------------------- entry

async function maybeEnter(state: IBotState, exchange: any) {
  const symbol = state.symbol
  if (!state.isRunning) {
    state.indicatorValue = '⏹ Stopped'
    return
  }
  if (state.pausedReason && state.pausedDay === today()) {
    const why: Record<string, string> = {
      DAILY_TARGET: `🎯 Daily target reached (+${r4(state.dailyPnL)} USDT). Resumes tomorrow (UTC).`,
      DAILY_LOSS: `🛑 Daily loss limit hit (${r4(state.dailyPnL)} USDT). Resumes tomorrow (UTC).`,
      MAX_TRADES: `⏸ Max trades for today reached. Resumes tomorrow (UTC).`,
    }
    state.indicatorValue = why[state.pausedReason] || `⏸ Paused: ${state.pausedReason}`
    return
  }
  if (state.cooldownUntil && state.cooldownUntil.getTime() > Date.now()) {
    const secs = Math.ceil((state.cooldownUntil.getTime() - Date.now()) / 1000)
    state.indicatorValue = `🛡️ Cooldown after losses (${secs}s)`
    return
  }

  const strategy = state.strategy || 'BOLLINGER_RSI_EMA'
  const tf = state.timeframe || defaultTimeframe(strategy)
  const limit = strategy === 'KRONOS_AI' ? 400 : 120
  const raw = await exchange.fetchOHLCV(symbol, tf, undefined, limit + 1)
  const candles = closedCandles(raw, tf)
  const ticker = await exchange.fetchTicker(symbol)
  const price = Number(ticker.last)
  state.lastPrice = price
  if (candles.length < 30 || !(price > 0)) {
    state.indicatorValue = 'Loading candles...'
    return
  }

  const targetPct = state.targetPct || 1
  const stopPct = state.stopLossPct || 0.5
  const tfMin = timeframeToMs(tf) / 60_000
  const holdMin = defaultHoldMinutes(state) || 60
  let signal = false

  if (strategy === 'KRONOS_AI') {
    const minProb = state.kronosMinProb || 0.55
    const f = await getKronos(state, candles, tf, Math.min(64, Math.max(1, Math.round(holdMin / tfMin))))
    signal = kronosSaysBuy(f, minProb, FEE_PCT)
    state.indicatorValue = f.ok
      ? `🔮 Kronos: target-first ${Math.round((f.prob_target_first || 0) * 100)}% (need ${Math.round(minProb * 100)}%) | exp ${r4(f.expected_return_pct || 0)}%`
      : `🔮 Kronos offline: ${f.error}`
  } else {
    signal = shouldBuy(candles, strategy)
    state.indicatorValue = getStrategyValue(candles, strategy)
    if (signal && state.useKronosFilter) {
      const f = await getKronos(state, candles, tf, Math.min(30, Math.max(1, Math.round(holdMin / tfMin))))
      if (!f.ok) {
        signal = false
        state.indicatorValue += ' | Kronos filter offline → no entry'
      } else if ((f.prob_up || 0) < 0.5) {
        signal = false
        state.indicatorValue += ` | Kronos filter: up ${Math.round((f.prob_up || 0) * 100)}% → skip`
      }
    }
  }
  if (!signal) return

  // Spread guard
  if (ticker.bid && ticker.ask && ticker.bid > 0) {
    const spreadPct = ((ticker.ask - ticker.bid) / ticker.bid) * 100
    if (spreadPct > MAX_SPREAD_PCT) {
      state.indicatorValue = `Spread too wide (${spreadPct.toFixed(3)}%) → skip`
      return
    }
  }

  // Time Machine gate (day-trader skill idea): skip when the coin's own history says the odds are against us
  if (state.useTimeMachine) {
    const tmTf = tf === '1m' ? '5m' : tf
    const hist = await getHistoryCached(exchange, symbol, tmTf, 30)
    const tmTfMin = timeframeToMs(tmTf) / 60_000
    const tm = runTimeMachine({
      candles: hist,
      entryPrice: price,
      entryTs: hist.length ? hist[hist.length - 1][0] : Date.now(),
      timeframe: tmTf,
      targetPct,
      stopPct,
      feePct: FEE_PCT,
      horizonBars: Math.max(1, Math.round(holdMin / tmTfMin)),
      replays: 2000,
    })
    state.timeMachine = { at: new Date(), ...tm }
    state.markModified('timeMachine')
    if (!tm.ok || tm.edge < 0) {
      state.indicatorValue = `⏳ Time Machine: ${tm.verdict} → skip`
      return
    }
  }

  // Risk Manager (day-trader skill idea): PASS / BLOCK
  const bal = await freeBalances(exchange, symbol)
  const verdict = checkEntry({
    mode: state.mode,
    tradeUSDT: state.tradeUSDT || 10,
    targetPct,
    stopLossPct: stopPct,
    feePct: FEE_PCT,
    freeQuote: bal.quote,
    minNotional: minNotional(exchange, symbol),
    dailyPnL: state.dailyPnL || 0,
    dailyMaxLossUSDT: state.dailyMaxLossUSDT,
    tradesToday: state.tradeCount || 0,
    maxTrades: state.maxTrades,
    maxLossPerTradeUSDT: state.maxLossPerTradeUSDT,
    minRewardRisk: state.minRewardRisk,
  })
  state.lastRisk = { at: new Date(), ...verdict }
  state.markModified('lastRisk')
  if (!verdict.pass) {
    state.indicatorValue = `🛡 Risk BLOCK: ${verdict.reasons[0]}`
    state.cooldownUntil = new Date(Date.now() + 60_000) // don't spam the same blocked entry
    return
  }

  await openPosition(state, exchange, verdict.sizedUSDT, price, bal.totalQuote)
}

async function openPosition(state: IBotState, exchange: any, usdt: number, price: number, balanceBefore: number) {
  const symbol = state.symbol
  const cid = newClientOrderId('rb_buy')
  state.status = 'BUYING'
  state.pendingClientOrderId = cid
  state.pendingReason = 'ENTRY'
  await state.save()

  console.log(`[ENGINE ${symbol}] ${state.mode} BUY $${usdt} (${state.strategy}) ~${price}`)
  let order: any
  try {
    order = await exchange.createMarketBuyOrderWithCost(symbol, usdt, { newClientOrderId: cid })
  } catch (e) {
    if (isUncertain(e)) throw e // stay BUYING → reconcile next tick
    state.status = 'IDLE'
    state.pendingClientOrderId = undefined
    state.pendingReason = undefined
    state.cooldownUntil = new Date(Date.now() + 60_000)
    setError(state, e)
    return
  }
  await finalizeBuy(state, exchange, order, balanceBefore)
}

async function finalizeBuy(state: IBotState, exchange: any, order: any, balanceBefore?: number) {
  const symbol = state.symbol
  if (!(Number(order?.filled) > 0) || order?.status === 'open') {
    order = await exchange.fetchOrder(order.id, symbol)
  }
  const filled = Number(order.filled)
  if (!(filled > 0)) {
    state.status = 'IDLE'
    state.pendingClientOrderId = undefined
    state.pendingReason = undefined
    setError(state, `Buy order ${order.id} was not filled (${order.status})`)
    return
  }

  const avg = Number(order.average) || Number(order.price) || state.lastPrice || 0
  const cost = Number(order.cost) || filled * avg
  const fees = await orderFees(exchange, symbol, order)

  // Coins we really own = filled − fee taken in the coin. Never trust more than the free balance.
  let qty = filled - fees.feeBase
  let entryCost = cost + (fees.feeQuote - fees.feeBase * avg)
  try {
    const bal = await freeBalances(exchange, symbol)
    if (bal.base < qty) {
      if (fees.estimated) entryCost = cost // fee was taken from the coin, not in USDT
      qty = bal.base
    }
  } catch {}

  state.status = 'HOLDING'
  state.entryPrice = avg
  state.quantity = qty
  state.entryCost = entryCost
  state.entryTime = new Date()
  state.peakPrice = avg
  state.pendingClientOrderId = undefined
  state.pendingReason = undefined
  state.safetyStopOrderId = undefined
  state.lastError = null

  await Trade.create({
    symbol,
    mode: state.mode,
    side: 'BUY',
    strategy: state.strategy,
    price: avg,
    entryPrice: avg,
    quantity: qty,
    cost,
    fee: fees.feeQuote,
    orderId: order.id,
    clientOrderId: order.clientOrderId,
    balanceBefore,
    note: fees.estimated ? 'fee estimated' : undefined,
  })
  console.log(`[ENGINE ${symbol}] BOUGHT ${qty} @ ${avg} cost ${r4(entryCost)} USDT`)
  await state.save()
  lastStopAttempt[symbol] = 0 // a new position always gets its exchange stop right away
  await placeSafetyStop(state, exchange)
}

// ---------------------------------------------------------------- holding / exit

/** A real STOP_LOSS_LIMIT order on Binance, a bit below the bot's own stop: protects the coin if the bot dies. */
async function placeSafetyStop(state: IBotState, exchange: any) {
  if (!EXCHANGE_STOP_ENABLED || state.safetyStopOrderId || !state.entryPrice || !state.quantity) return
  const symbol = state.symbol
  if (Date.now() - (lastStopAttempt[symbol] || 0) < 60_000) return
  lastStopAttempt[symbol] = Date.now()

  const stopPct = (state.stopLossPct || 0.5) + SAFETY_STOP_EXTRA_PCT
  const stopPrice = formatPrice(exchange, symbol, state.entryPrice * (1 - stopPct / 100))
  const limitPrice = formatPrice(exchange, symbol, stopPrice * 0.99)
  const qty = formatOrderAmount(exchange, symbol, state.quantity)
  if (!(qty > 0) || qty * limitPrice < minNotional(exchange, symbol)) return

  try {
    const o = await exchange.createOrder(symbol, 'limit', 'sell', qty, limitPrice, {
      stopLossPrice: stopPrice,
      timeInForce: 'GTC',
      newClientOrderId: newClientOrderId('rb_stop'),
    })
    state.safetyStopOrderId = String(o.id)
    state.safetyStopPrice = stopPrice
    console.log(`[ENGINE ${symbol}] Safety stop on Binance @ ${stopPrice}`)
  } catch (e: any) {
    setError(state, `Could not place exchange safety stop: ${e?.message || e}`)
  }
}

/** Returns true if the exchange-side stop already closed the position. */
async function checkSafetyStop(state: IBotState, exchange: any): Promise<boolean> {
  if (!state.safetyStopOrderId) return false
  const symbol = state.symbol
  if (Date.now() - (lastStopCheck[symbol] || 0) < 20_000) return false
  lastStopCheck[symbol] = Date.now()
  try {
    const o = await exchange.fetchOrder(state.safetyStopOrderId, symbol)
    if (o.status === 'closed' && Number(o.filled) > 0) {
      await finalizeSell(state, exchange, o, 'EXCHANGE_STOP')
      return true
    }
    if (['canceled', 'expired', 'rejected'].includes(o.status)) {
      state.safetyStopOrderId = undefined // re-placed on a later tick
    }
  } catch (e) {
    if (isOrderNotFound(e)) state.safetyStopOrderId = undefined
  }
  return false
}

async function manageHolding(state: IBotState, exchange: any) {
  if (await checkSafetyStop(state, exchange)) return

  const ticker = await exchange.fetchTicker(state.symbol)
  const price = Number(ticker.last)
  if (!(price > 0)) return
  state.lastPrice = price
  state.peakPrice = Math.max(state.peakPrice || state.entryPrice || price, price)

  if (!state.safetyStopOrderId) await placeSafetyStop(state, exchange)

  const entry = state.entryPrice || price
  const pct = ((price - entry) / entry) * 100
  state.indicatorValue = `📈 Holding ${pct >= 0 ? '+' : ''}${pct.toFixed(2)}% (≈${(pct - 2 * FEE_PCT).toFixed(2)}% after fees)`

  let reason: string | null = null
  if (state.command === 'SELL_NOW') {
    reason = 'MANUAL'
  } else {
    reason = shouldSell(entry, price, state.targetPct || 1, state.stopLossPct || 0.5, state.peakPrice, state.strategy, FEE_PCT)
    const hold = defaultHoldMinutes(state)
    if (!reason && hold && state.entryTime && Date.now() - new Date(state.entryTime).getTime() > hold * 60_000) {
      reason = 'TIME_EXIT'
    }
  }
  if (reason) await closePosition(state, exchange, reason, price)
}

async function closePosition(state: IBotState, exchange: any, reason: string, price: number) {
  const symbol = state.symbol

  // 1. Remove the exchange stop first (it locks the coins). If it already filled, use that fill.
  if (state.safetyStopOrderId) {
    const id = state.safetyStopOrderId
    try {
      await exchange.cancelOrder(id, symbol)
    } catch (e) {
      if (!isOrderNotFound(e)) {
        try {
          const o = await exchange.fetchOrder(id, symbol)
          if (o.status === 'closed' && Number(o.filled) > 0) {
            await finalizeSell(state, exchange, o, 'EXCHANGE_STOP')
            return
          }
        } catch {}
        throw e
      }
    }
    try {
      const o = await exchange.fetchOrder(id, symbol)
      if (Number(o.filled) > 0 && o.status === 'closed') {
        await finalizeSell(state, exchange, o, 'EXCHANGE_STOP')
        return
      }
    } catch {}
    state.safetyStopOrderId = undefined
  }

  // 2. Sell what we really have (fee-aware, truncated to step size)
  const bal = await freeBalances(exchange, symbol)
  const qty = formatOrderAmount(exchange, symbol, Math.min(state.quantity || 0, bal.base))
  if (!(qty > 0) || qty * price < minNotional(exchange, symbol)) {
    // Coins are gone (sold on Binance by hand) or only dust is left → close the record, cannot sell.
    await Trade.create({
      symbol, mode: state.mode, side: 'SELL', strategy: state.strategy, price, entryPrice: state.entryPrice,
      quantity: qty, reason: 'CLOSED_OUTSIDE_BOT', note: `Free ${bal.base} too small to sell; position record closed`, endedAt: new Date(),
    })
    resetPosition(state)
    setError(state, `Position closed without selling: free balance ${bal.base} is below Binance minimum`)
    return
  }

  const cid = newClientOrderId('rb_sell')
  state.status = 'SELLING'
  state.pendingClientOrderId = cid
  state.pendingReason = reason
  await state.save()

  console.log(`[ENGINE ${symbol}] ${state.mode} SELL ${qty} (${reason}) ~${price}`)
  let order: any
  try {
    order = await exchange.createMarketSellOrder(symbol, qty, { newClientOrderId: cid })
  } catch (e) {
    if (isUncertain(e)) throw e // stay SELLING → reconcile next tick
    state.status = 'HOLDING'
    state.pendingClientOrderId = undefined
    state.pendingReason = undefined
    throw e
  }
  await finalizeSell(state, exchange, order, reason)
}

async function finalizeSell(state: IBotState, exchange: any, order: any, reason: string) {
  const symbol = state.symbol
  if (!(Number(order?.filled) > 0) || order?.status === 'open') {
    order = await exchange.fetchOrder(order.id, symbol)
  }
  const filled = Number(order.filled)
  if (!(filled > 0)) {
    state.status = 'HOLDING'
    state.pendingClientOrderId = undefined
    state.pendingReason = undefined
    setError(state, `Sell order ${order.id} was not filled (${order.status})`)
    return
  }

  const avg = Number(order.average) || Number(order.price) || state.lastPrice || 0
  const proceeds = Number(order.cost) || filled * avg
  const fees = await orderFees(exchange, symbol, order)
  const portion = state.quantity ? Math.min(1, filled / state.quantity) : 1
  const costBasis = (state.entryCost || (state.entryPrice || avg) * filled) * portion
  const pnl = proceeds - fees.feeQuote - costBasis

  state.realizedPnL = (state.realizedPnL || 0) + pnl
  state.dailyPnL = (state.dailyPnL || 0) + pnl
  state.dailyFees = (state.dailyFees || 0) + fees.feeQuote
  state.tradeCount = (state.tradeCount || 0) + 1
  state.exitPrice = avg

  if (pnl < 0) {
    state.consecutiveLosses = (state.consecutiveLosses || 0) + 1
    if (state.consecutiveLosses >= 3) {
      state.cooldownUntil = new Date(Date.now() + LOSS_STREAK_COOLDOWN_MS)
      state.consecutiveLosses = 0
    }
  } else {
    state.consecutiveLosses = 0
  }

  if (state.strategy === 'AUTO_COMPOUND_10PCT' && pnl > 0) {
    state.tradeUSDT = Math.min(MAX_TRADE_USDT, Math.round(((state.tradeUSDT || 10) + pnl) * 100) / 100)
  }

  let balanceAfter: number | undefined
  try { balanceAfter = (await freeBalances(exchange, symbol)).totalQuote } catch {}

  await Trade.create({
    symbol,
    mode: state.mode,
    side: 'SELL',
    strategy: state.strategy,
    price: avg,
    entryPrice: state.entryPrice,
    quantity: filled,
    cost: proceeds,
    fee: fees.feeQuote,
    pnl,
    reason,
    orderId: order.id,
    clientOrderId: order.clientOrderId,
    balanceAfter,
    endedAt: new Date(),
  })
  console.log(`[ENGINE ${symbol}] SOLD (${reason}) pnl ${r4(pnl)} USDT after fees`)

  resetPosition(state)
  applyDailyLimits(state)
}

function resetPosition(state: IBotState) {
  state.status = 'IDLE'
  state.entryPrice = undefined
  state.quantity = undefined
  state.entryCost = undefined
  state.entryTime = undefined
  state.peakPrice = undefined
  state.safetyStopOrderId = undefined
  state.safetyStopPrice = undefined
  state.pendingClientOrderId = undefined
  state.pendingReason = undefined
  state.command = null
}

// ---------------------------------------------------------------- crash recovery

async function reconcilePending(state: IBotState, exchange: any) {
  const wasBuying = state.status === 'BUYING'
  const revert = () => {
    state.status = wasBuying ? 'IDLE' : 'HOLDING'
    state.pendingClientOrderId = undefined
    state.pendingReason = undefined
  }
  const cid = state.pendingClientOrderId
  if (!cid) return revert()

  let order: any
  try {
    order = await exchange.fetchOrder(undefined, state.symbol, { origClientOrderId: cid })
  } catch (e) {
    if (isOrderNotFound(e)) {
      console.warn(`[ENGINE ${state.symbol}] pending order ${cid} never reached Binance → revert`)
      return revert()
    }
    throw e
  }
  if (order.status === 'open') return // wait
  if (Number(order.filled) > 0) {
    if (wasBuying) await finalizeBuy(state, exchange, order)
    else await finalizeSell(state, exchange, order, state.pendingReason || 'RECOVERED')
  } else {
    revert()
  }
}

// ---------------------------------------------------------------- tick / loops

/** One step for one symbol. Returns the delay before the next step, or null when nothing is left to do. */
export async function engineTick(symbol: string): Promise<number | null> {
  const state = await acquireLease(symbol)
  if (!state) return 15_000 // another engine owns this symbol
  if (!needsEngine(state)) {
    await releaseLease(symbol)
    return null
  }

  if ((state.status as string) === 'STOPPED') state.status = 'IDLE'
  dailyReset(state)
  const exchange = await getExchange(state.mode || 'TESTNET')

  try {
    if (state.status === 'BUYING' || state.status === 'SELLING') await reconcilePending(state, exchange)
    if (state.status === 'HOLDING') await manageHolding(state, exchange)
    else if (state.status === 'IDLE') {
      if (state.command) state.command = null // nothing to sell
      await maybeEnter(state, exchange)
    }
  } catch (e) {
    setError(state, e)
    await state.save()
    return 15_000
  }

  await state.save()
  return loopDelayMs(state.strategy || '')
}

const loops: Record<string, boolean> = {}
let engineStarted = false

async function runSymbolLoop(symbol: string) {
  if (loops[symbol]) return
  loops[symbol] = true
  console.log(`[ENGINE] loop start ${symbol}`)
  try {
    while (true) {
      let delay: number | null
      try {
        delay = await engineTick(symbol)
      } catch (e: any) {
        console.error(`[ENGINE ${symbol}] tick failed:`, e?.message || e)
        delay = 15_000
      }
      if (delay === null) break
      await sleep(delay)
    }
  } finally {
    delete loops[symbol]
    console.log(`[ENGINE] loop end ${symbol}`)
  }
}

async function superviseOnce() {
  const states = await BotState.find(
    { $or: [{ isRunning: true }, { status: { $in: ['BUYING', 'HOLDING', 'SELLING'] } }, { command: { $ne: null } }] },
    { symbol: 1 }
  )
  for (const s of states) {
    if (!loops[s.symbol]) runSymbolLoop(s.symbol)
  }
  await EngineHeartbeat.updateOne(
    { _id: 'engine' },
    {
      $set: { owner: ENGINE_OWNER, host: os.hostname(), pid: process.pid, beatAt: new Date(), symbols: Object.keys(loops) },
      $setOnInsert: { startedAt: new Date() },
    },
    { upsert: true }
  )
}

/** Keeps a Render free web service awake by calling its own public URL every 10 minutes. */
function startKeepAlive() {
  const base = process.env.KEEP_ALIVE_URL || process.env.RENDER_EXTERNAL_URL
  if (!base || String(process.env.KEEP_ALIVE || 'true').toLowerCase() === 'false') return
  const url = `${base.replace(/\/+$/, '')}/api/health`
  console.log(`[ENGINE] keep-alive ping every 10 min → ${url}`)
  setInterval(() => {
    fetch(url, { cache: 'no-store' }).catch((e) => console.warn('[ENGINE] keep-alive failed:', e?.message))
  }, 10 * 60_000)
}

/**
 * Bots saved by the old code have no `mode`. The old /api/start always used the dashboard's
 * tradingMode, so that is the best guess for where their coins are. Logged so the user can check.
 */
async function migrateLegacyStates() {
  try {
    const BotConfig = (await import('@/app/models/BotConfig')).default
    const cfg = await BotConfig.findOne()
    const mode = cfg?.tradingMode || 'TESTNET'
    const legacy = await BotState.collection.find({ mode: { $exists: false } }).toArray()
    for (const doc of legacy) {
      await BotState.collection.updateOne(
        { _id: doc._id },
        { $set: { mode, lastError: `Old bot record: account assumed ${mode}. Check it on Binance.`, lastErrorAt: new Date() } }
      )
      console.warn(`[ENGINE] legacy bot ${doc.symbol} (${doc.status}) assigned mode ${mode}`)
    }
  } catch (e: any) {
    console.error('[ENGINE] legacy migration failed:', e?.message || e)
  }
}

export async function startEngine() {
  if (engineStarted) return
  engineStarted = true
  // The database may be briefly unreachable at boot (Atlas hiccup, cold start): keep retrying, never give up.
  for (let attempt = 1; ; attempt++) {
    try {
      await connectDB()
      break
    } catch (e: any) {
      console.error(`[ENGINE] database not reachable (attempt ${attempt}), retrying in 15s:`, e?.message || e)
      await sleep(15_000)
    }
  }
  await migrateLegacyStates()
  console.log(`[ENGINE] started as ${ENGINE_OWNER} (fee ${FEE_PCT}%/side, exchange stop ${EXCHANGE_STOP_ENABLED ? 'on' : 'off'})`)
  startKeepAlive()
  const loop = async () => {
    while (true) {
      try {
        await superviseOnce()
      } catch (e: any) {
        console.error('[ENGINE] supervisor error:', e?.message || e)
      }
      await sleep(5000)
    }
  }
  loop()
}

export function activeSymbols() {
  return Object.keys(loops)
}
