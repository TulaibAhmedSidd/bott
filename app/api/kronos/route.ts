export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 60

import { NextRequest, NextResponse } from 'next/server'
import connectDB from '@/app/mongodb'
import BotConfig from '@/app/models/BotConfig'
import { getExchange, closedCandles, timeframeToMs, FEE_PCT } from '@/app/bot/exchange'
import { kronosForecast, kronosHealth, kronosSaysBuy } from '@/app/bot/kronos'
import { cleanSymbol, errorResponse } from '@/app/lib/validate'

/** GET /api/kronos?symbol=BTC/USDT&target=1.2&stop=0.8&tf=15m&hold=120  → live Kronos forecast */
export async function GET(req: NextRequest) {
  try {
    const p = req.nextUrl.searchParams
    if (p.get('health')) return NextResponse.json(await kronosHealth())

    const symbol = cleanSymbol(p.get('symbol') || 'BTC/USDT')
    const tf = ['5m', '15m', '30m', '1h'].includes(p.get('tf') || '') ? p.get('tf')! : '15m'
    const target = Math.min(20, Math.max(0.3, Number(p.get('target') || 1.2)))
    const stop = Math.min(20, Math.max(0.1, Number(p.get('stop') || 0.8)))
    const hold = Math.min(1440, Math.max(15, Number(p.get('hold') || 120)))
    const minProb = Math.min(0.95, Math.max(0.3, Number(p.get('minProb') || 0.55)))

    await connectDB()
    const config = await BotConfig.findOne()
    const exchange = await getExchange(config?.tradingMode || 'TESTNET')
    const raw = await exchange.fetchOHLCV(symbol, tf, undefined, 401)
    const candles = closedCandles(raw, tf)
    const tfMin = timeframeToMs(tf) / 60_000

    const f = await kronosForecast({
      candles,
      timeframeMinutes: tfMin,
      predLen: Math.min(64, Math.max(1, Math.round(hold / tfMin))),
      samples: 16,
      targetPct: target,
      stopPct: stop,
      feePct: FEE_PCT,
    })
    return NextResponse.json({ symbol, timeframe: tf, target, stop, minProb, wouldBuy: kronosSaysBuy(f, minProb, FEE_PCT), forecast: f })
  } catch (e) {
    return errorResponse(e)
  }
}
