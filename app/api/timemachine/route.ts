export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 60

import { NextRequest, NextResponse } from 'next/server'
import connectDB from '@/app/mongodb'
import BotConfig from '@/app/models/BotConfig'
import { getExchange, timeframeToMs, FEE_PCT } from '@/app/bot/exchange'
import { runTimeMachine, getHistoryCached } from '@/app/bot/timemachine'
import { checkEntry } from '@/app/bot/risk'
import { cleanSymbol, errorResponse } from '@/app/lib/validate'

/**
 * GET /api/timemachine?symbol=BTC/USDT&target=1.2&stop=0.8&hold=120&tf=15m&usdt=20
 * Replays the next `hold` minutes thousands of times from the coin's own last 30 days (same time of day),
 * plus what really happened on each past day at this time. Also returns the risk check for that trade.
 */
export async function GET(req: NextRequest) {
  try {
    const p = req.nextUrl.searchParams
    const symbol = cleanSymbol(p.get('symbol') || 'BTC/USDT')
    const tf = ['5m', '15m', '30m', '1h'].includes(p.get('tf') || '') ? p.get('tf')! : '15m'
    const target = Math.min(50, Math.max(0.3, Number(p.get('target') || 1.2)))
    const stop = Math.min(50, Math.max(0.1, Number(p.get('stop') || 0.8)))
    const hold = Math.min(1440, Math.max(5, Number(p.get('hold') || 120)))
    const usdt = Math.max(1, Number(p.get('usdt') || 20))
    const seed = Math.round(Number(p.get('seed') || 19))

    await connectDB()
    const config = await BotConfig.findOne()
    const mode = config?.tradingMode || 'TESTNET'
    const exchange = await getExchange(mode)
    const hist = await getHistoryCached(exchange, symbol, tf, 30)
    if (!hist.length) return NextResponse.json({ error: 'No candle history' }, { status: 502 })
    const last = hist[hist.length - 1]

    const tm = runTimeMachine({
      candles: hist,
      entryPrice: last[4],
      entryTs: last[0],
      timeframe: tf,
      targetPct: target,
      stopPct: stop,
      feePct: FEE_PCT,
      horizonBars: Math.max(1, Math.round(hold / (timeframeToMs(tf) / 60_000))),
      replays: 5000,
      seed,
    })

    const risk = checkEntry({
      mode,
      tradeUSDT: usdt,
      targetPct: target,
      stopLossPct: stop,
      feePct: FEE_PCT,
      freeQuote: Number.MAX_SAFE_INTEGER, // balance not checked in this preview
      minNotional: 5,
      dailyPnL: 0,
      dailyMaxLossUSDT: config?.dailyMaxLossUSDT,
      tradesToday: 0,
      maxLossPerTradeUSDT: config?.maxLossPerTradeUSDT,
      minRewardRisk: config?.minRewardRisk,
    })

    return NextResponse.json({ symbol, timeframe: tf, entryPrice: last[4], target, stop, holdMinutes: hold, timeMachine: tm, risk })
  } catch (e) {
    return errorResponse(e)
  }
}
