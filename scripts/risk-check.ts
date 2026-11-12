/**
 * Risk Manager from the command line. Never trades.
 *   npm run risk -- --usdt 20 --target 1.2 --stop 0.8 [--mode TESTNET] [--free 100] [--daily-pnl 0]
 *                   [--daily-max-loss 5] [--max-loss-per-trade 0.5] [--trades-today 0] [--max-trades 10]
 */
import '../worker/env'
import { checkEntry } from '../app/bot/risk'
import { FEE_PCT } from '../app/bot/exchange'

const arg = (name: string, def?: string) => {
  const i = process.argv.indexOf(`--${name}`)
  return i > -1 ? process.argv[i + 1] : def
}
const n = (name: string, def?: number) => (arg(name) !== undefined ? Number(arg(name)) : def)

const v = checkEntry({
  mode: (arg('mode', 'TESTNET') as 'TESTNET' | 'LIVE'),
  tradeUSDT: n('usdt', 20)!,
  targetPct: n('target', 1.2)!,
  stopLossPct: n('stop', 0.8)!,
  feePct: FEE_PCT,
  freeQuote: n('free', 1e9)!,
  minNotional: 5,
  dailyPnL: n('daily-pnl', 0)!,
  dailyMaxLossUSDT: n('daily-max-loss', 5),
  tradesToday: n('trades-today', 0)!,
  maxTrades: n('max-trades'),
  maxLossPerTradeUSDT: n('max-loss-per-trade'),
  minRewardRisk: n('min-rr'),
})

if (process.argv.includes('--json')) {
  console.log(JSON.stringify(v, null, 2))
} else {
  console.log(v.pass ? 'PASS' : 'BLOCK')
  console.log(`  size $${v.sizedUSDT}, worst-case loss at stop $${v.maxLossUSDT}, reward:risk ${v.rewardRisk} (after fees), needs ${Math.round(v.breakEvenWinRate * 100)}% wins to break even`)
  for (const r of v.reasons) console.log(`  BLOCK: ${r}`)
  for (const w of v.warnings) console.log(`  warning: ${w}`)
}
process.exit(v.pass ? 0 : 1)
