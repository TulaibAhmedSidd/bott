/**
 * Pre-trade Risk Manager + position sizing.
 * Idea ported from the day-trader skill (trader-risk / trader-budget, MIT, Jake Schincariol),
 * adapted to Binance Spot crypto: every NEW entry gets PASS or BLOCK with a reason.
 * Exits are never blocked.
 */

export const MAX_TRADE_USDT = Number(process.env.MAX_TRADE_USDT || 200)

export function liveTradingAllowed() {
  return String(process.env.ALLOW_LIVE_TRADING || '').toLowerCase() === 'true'
}

export interface RiskInput {
  mode: 'TESTNET' | 'LIVE'
  tradeUSDT: number
  targetPct: number
  stopLossPct: number
  feePct: number
  freeQuote: number
  minNotional: number
  dailyPnL: number
  dailyMaxLossUSDT?: number
  tradesToday: number
  maxTrades?: number
  maxLossPerTradeUSDT?: number
  minRewardRisk?: number
  cashBufferUSDT?: number
}

export interface RiskVerdict {
  pass: boolean
  reasons: string[]
  warnings: string[]
  /** USDT to spend on this entry after sizing */
  sizedUSDT: number
  /** Worst-case loss at the stop, fees included */
  maxLossUSDT: number
  /** Net reward : risk after fees */
  rewardRisk: number
  /** Win rate needed to break even with this reward : risk */
  breakEvenWinRate: number
}

const r2 = (n: number) => Math.round(n * 100) / 100

export function checkEntry(i: RiskInput): RiskVerdict {
  const reasons: string[] = []
  const warnings: string[] = []
  const fees = 2 * i.feePct

  // --- sizing (trader-budget idea): never risk more than maxLossPerTradeUSDT at the stop
  const lossFraction = (i.stopLossPct + fees) / 100
  let sized = i.tradeUSDT
  if (i.maxLossPerTradeUSDT && i.maxLossPerTradeUSDT > 0 && lossFraction > 0) {
    sized = Math.min(sized, i.maxLossPerTradeUSDT / lossFraction)
  }
  if (sized > MAX_TRADE_USDT) {
    warnings.push(`Trade size capped at MAX_TRADE_USDT=${MAX_TRADE_USDT}`)
    sized = MAX_TRADE_USDT
  }
  sized = Math.floor(sized * 100) / 100

  const maxLossUSDT = sized * lossFraction
  const netReward = i.targetPct - fees
  const netRisk = i.stopLossPct + fees
  const rewardRisk = netRisk > 0 ? netReward / netRisk : 0
  const breakEvenWinRate = netReward + netRisk > 0 ? netRisk / (netReward + netRisk) : 1

  // --- checks
  if (i.mode === 'LIVE' && !liveTradingAllowed()) {
    reasons.push('LIVE trading is switched off on the server (set ALLOW_LIVE_TRADING=true to allow it)')
  }
  if (!(i.stopLossPct > 0)) reasons.push('A stop-loss is required')
  if (netReward <= 0) reasons.push(`Target ${i.targetPct}% does not cover fees (${fees}% round trip)`)
  if (sized < i.minNotional * 1.05) {
    reasons.push(`Order $${r2(sized)} is below Binance minimum ~$${r2(i.minNotional * 1.05)}`)
  }
  const buffer = i.cashBufferUSDT ?? 0.5
  if (sized + buffer > i.freeQuote) {
    reasons.push(`Not enough USDT: need $${r2(sized + buffer)}, free $${r2(i.freeQuote)}`)
  }
  if (i.maxTrades && i.tradesToday >= i.maxTrades) {
    reasons.push(`Max trades for today reached (${i.tradesToday}/${i.maxTrades})`)
  }
  if (i.dailyMaxLossUSDT && i.dailyMaxLossUSDT > 0) {
    if (i.dailyPnL <= -i.dailyMaxLossUSDT) {
      reasons.push(`Daily loss limit hit (${r2(i.dailyPnL)} / -${i.dailyMaxLossUSDT} USDT)`)
    } else if (i.dailyPnL - maxLossUSDT < -i.dailyMaxLossUSDT) {
      reasons.push(`This trade could break today's loss limit (worst case ${r2(i.dailyPnL - maxLossUSDT)} USDT)`)
    }
  }
  const minRR = i.minRewardRisk ?? 0.3
  if (rewardRisk < minRR) {
    reasons.push(`Reward:risk ${r2(rewardRisk)} is below minimum ${minRR}`)
  } else if (rewardRisk < 1) {
    warnings.push(`Reward:risk ${r2(rewardRisk)} — needs ${Math.round(breakEvenWinRate * 100)}% wins to break even`)
  }
  if (i.mode === 'LIVE') warnings.push('LIVE account: real money')

  return {
    pass: reasons.length === 0,
    reasons,
    warnings,
    sizedUSDT: sized,
    maxLossUSDT: r2(maxLossUSDT),
    rewardRisk: r2(rewardRisk),
    breakEvenWinRate: Math.round(breakEvenWinRate * 1000) / 1000,
  }
}
