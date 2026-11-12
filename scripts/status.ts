/**
 * Read-only status of every bot and the engine (needs MONGO_URI). Never trades, never prints secrets.
 *   npm run status [-- --json]
 */
import '../worker/env'
import mongoose from 'mongoose'
import connectDB from '../app/mongodb'
import BotState from '../app/models/BotState'
import Trade from '../app/models/Trade'
import { getEngineStatus } from '../app/lib/engineStatus'

async function main() {
  await connectDB()
  const engine = await getEngineStatus()
  const bots = await BotState.find({}).lean()
  const since = new Date(new Date().toISOString().slice(0, 10))
  const sells: any[] = await Trade.find({ side: 'SELL', endedAt: { $gte: since } }).lean()

  const out = {
    engine,
    todayUTC: { trades: sells.length, pnlUSDT: sells.reduce((a, t) => a + (t.pnl || 0), 0), wins: sells.filter((t) => (t.pnl || 0) > 0).length },
    bots: bots.map((b: any) => ({
      symbol: b.symbol, mode: b.mode, status: b.status, running: b.isRunning, strategy: b.strategy,
      tradeUSDT: b.tradeUSDT, targetPct: b.targetPct, stopLossPct: b.stopLossPct,
      dailyPnL: b.dailyPnL, realizedPnL: b.realizedPnL, paused: b.pausedReason, lastError: b.lastError,
      entryPrice: b.entryPrice, lastPrice: b.lastPrice, indicator: b.indicatorValue,
    })),
  }

  if (process.argv.includes('--json')) console.log(JSON.stringify(out, null, 2))
  else {
    console.log(`Engine: ${engine.online ? 'ONLINE' : 'OFFLINE'}${engine.ageSeconds != null ? ` (last beat ${engine.ageSeconds}s ago)` : ''}`)
    console.log(`Today (UTC): ${out.todayUTC.trades} closed trades, ${out.todayUTC.wins} wins, PnL ${out.todayUTC.pnlUSDT.toFixed(4)} USDT after fees`)
    for (const b of out.bots) {
      console.log(`- ${b.symbol} [${b.mode}] ${b.status}${b.running ? ' running' : ' stopped'} ${b.strategy} $${b.tradeUSDT} +${b.targetPct}%/-${b.stopLossPct}% today ${(b.dailyPnL || 0).toFixed(4)}${b.paused ? ` PAUSED:${b.paused}` : ''}`)
      if (b.lastError) console.log(`    last error: ${b.lastError}`)
    }
  }
  await mongoose.disconnect()
}

main().catch((e) => {
  console.error(e?.message || e)
  process.exit(1)
})
