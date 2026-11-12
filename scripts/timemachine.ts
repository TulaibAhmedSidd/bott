/**
 * Time Machine from the command line (uses PUBLIC Binance market data, no API keys, never trades).
 *   npm run timemachine -- BTC/USDT --target 1.2 --stop 0.8 --hold 120 --tf 15m --days 30 --seed 19 [--json]
 */
import '../worker/env'
import { runTimeMachine, fetchHistory } from '../app/bot/timemachine'
import { timeframeToMs, FEE_PCT } from '../app/bot/exchange'

function arg(name: string, def: string) {
  const i = process.argv.indexOf(`--${name}`)
  return i > -1 && process.argv[i + 1] ? process.argv[i + 1] : def
}

async function main() {
  const symbol = (process.argv[2] && !process.argv[2].startsWith('--') ? process.argv[2] : 'BTC/USDT').toUpperCase()
  const tf = arg('tf', '15m')
  const target = Number(arg('target', '1.2'))
  const stop = Number(arg('stop', '0.8'))
  const hold = Number(arg('hold', '120'))
  const days = Number(arg('days', '30'))
  const seed = Number(arg('seed', '19'))
  const replays = Number(arg('replays', '10000'))

  const ccxt = await import('ccxt')
  const ex = new ccxt.binance({ enableRateLimit: true, options: { defaultType: 'spot', fetchMarkets: ['spot'] } }) // public data only
  const hist = await fetchHistory(ex, symbol, tf, days)
  const last = hist[hist.length - 1]
  const r = runTimeMachine({
    candles: hist, entryPrice: last[4], entryTs: last[0], timeframe: tf, targetPct: target, stopPct: stop,
    feePct: FEE_PCT, horizonBars: Math.max(1, Math.round(hold / (timeframeToMs(tf) / 60_000))), replays, seed,
  })

  if (process.argv.includes('--json')) {
    console.log(JSON.stringify({ symbol, timeframe: tf, entryPrice: last[4], target, stop, holdMinutes: hold, ...r }, null, 2))
    return
  }
  if (!r.ok) {
    console.log(`Time Machine refused: ${r.error}`)
    process.exit(1)
  }
  console.log(`${r.replays} replays of the next ${hold} min for ${symbol} from ${last[4]} (${tf} bars, ${r.daysInPool} days of history, seed ${r.seed}).`)
  console.log(`  target first  ${r.targetFirst}%   (+${target}%)`)
  console.log(`  stop first    ${r.stopFirst}%   (-${stop}%)`)
  console.log(`  neither       ${r.neither}%`)
  console.log(`  green         ${r.green}%`)
  console.log(`  End move: median ${r.medianEndPct}%, 90% of replays between ${r.p5EndPct}% and ${r.p95EndPct}%.`)
  console.log(`  Average R ${r.avgR}  (fees ${2 * FEE_PCT}% round trip included). Break-even needs ${r.breakEven}% of resolved replays to hit the target; got ${r.targetShareOfResolved}%.`)
  console.log(`History: entering at this time of day on ${r.history.trades} past days → ${r.history.target} target, ${r.history.stop} stop, ${r.history.neither} neither. Average R ${r.history.avgR}.`)
  console.log(r.verdict)
  console.log('This is a replay of the last 30 days, not a prediction.')
}

main().catch((e) => {
  console.error(e?.message || e)
  process.exit(1)
})
