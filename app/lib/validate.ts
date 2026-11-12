import { minTargetPct } from '@/app/bot/strategy'
import { FEE_PCT } from '@/app/bot/exchange'
import { MAX_TRADE_USDT } from '@/app/bot/risk'

export const STRATEGIES = [
  'KRONOS_AI',
  'BOLLINGER_RSI_EMA',
  'MEAN_REVERSION',
  'VWAP',
  'TREND_MOMENTUM',
  'MACD',
  'BOLLINGER',
  'DAILY_PCT',
  'RSI',
  'SECONDS_MICRO_SCALPER',
  'MICRO_DIP_HUNTER',
  'MOMENTUM_BLITZ',
  'AUTO_COMPOUND_10PCT',
] as const

const SYMBOL_RE = /^[A-Z0-9]{2,15}\/USDT$/
const TIMEFRAMES = ['1m', '3m', '5m', '15m', '30m', '1h', '4h']

export class ValidationError extends Error {}

export function cleanSymbol(v: unknown): string {
  const s = String(v ?? '').trim().toUpperCase()
  if (!SYMBOL_RE.test(s)) throw new ValidationError(`Invalid symbol "${s}" (expected like BTC/USDT)`)
  return s
}

export function cleanMode(v: unknown): 'TESTNET' | 'LIVE' {
  if (v === 'TESTNET' || v === 'LIVE') return v
  throw new ValidationError('Mode must be TESTNET or LIVE')
}

function num(name: string, v: unknown, min: number, max: number): number {
  const n = Number(v)
  if (!Number.isFinite(n) || n < min || n > max) throw new ValidationError(`${name} must be between ${min} and ${max}`)
  return n
}

/** Validates bot settings from a request body. Only fields that are present are returned. */
export function cleanSettings(body: any) {
  const out: Record<string, any> = {}
  if (body.strategy !== undefined) {
    if (!STRATEGIES.includes(body.strategy)) throw new ValidationError(`Unknown strategy ${body.strategy}`)
    out.strategy = body.strategy
  }
  if (body.tradeUSDT !== undefined) out.tradeUSDT = num('Trade size (USDT)', body.tradeUSDT, 6, MAX_TRADE_USDT)
  if (body.dailyTarget !== undefined) out.dailyTarget = num('Take profit %', body.dailyTarget, minTargetPct(FEE_PCT), 50)
  if (body.stopLoss !== undefined) out.stopLoss = num('Stop loss %', body.stopLoss, 0.1, 50)
  if (body.maxTrades !== undefined && body.maxTrades !== null && body.maxTrades !== '') out.maxTrades = Math.round(num('Max trades/day', body.maxTrades, 1, 500))
  if (body.timeframe !== undefined && body.timeframe !== null && body.timeframe !== '') {
    if (!TIMEFRAMES.includes(body.timeframe)) throw new ValidationError('Invalid timeframe')
    out.timeframe = body.timeframe
  }
  if (body.dailyTargetUSDT !== undefined) out.dailyTargetUSDT = num('Daily profit target (USDT)', body.dailyTargetUSDT, 0, 100000)
  if (body.dailyMaxLossUSDT !== undefined) out.dailyMaxLossUSDT = num('Daily max loss (USDT)', body.dailyMaxLossUSDT, 0.5, 100000)
  if (body.maxLossPerTradeUSDT !== undefined && body.maxLossPerTradeUSDT !== null && body.maxLossPerTradeUSDT !== '')
    out.maxLossPerTradeUSDT = num('Max loss per trade (USDT)', body.maxLossPerTradeUSDT, 0.05, 100000)
  if (body.minRewardRisk !== undefined) out.minRewardRisk = num('Min reward:risk', body.minRewardRisk, 0, 10)
  if (body.kronosMinProb !== undefined) out.kronosMinProb = num('Kronos min probability', body.kronosMinProb, 0.3, 0.95)
  if (body.maxHoldMinutes !== undefined && body.maxHoldMinutes !== null && body.maxHoldMinutes !== '')
    out.maxHoldMinutes = Math.round(num('Max hold minutes', body.maxHoldMinutes, 1, 60 * 24 * 7))
  if (body.useKronosFilter !== undefined) out.useKronosFilter = !!body.useKronosFilter
  if (body.useTimeMachine !== undefined) out.useTimeMachine = !!body.useTimeMachine
  return out
}

export function errorResponse(e: any) {
  const status = e instanceof ValidationError ? 400 : 500
  if (status === 500) console.error('[API]', e)
  return Response.json({ error: e?.message || 'Server error' }, { status })
}
