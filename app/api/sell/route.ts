export const runtime = 'nodejs'

import { NextResponse } from 'next/server'
import BotState from '@/app/models/BotState'
import connectDB from '@/app/mongodb'
import { cleanSymbol, errorResponse } from '@/app/lib/validate'
import { getEngineStatus } from '@/app/lib/engineStatus'

/**
 * Manual sell. Queues a SELL_NOW command; the engine sells on the bot's OWN account (TESTNET or LIVE)
 * within a few seconds. The dashboard never sends orders itself, so it can never sell on the wrong account.
 */
export async function POST(req: Request) {
  try {
    await connectDB()
    const body = await req.json().catch(() => ({}))
    const symbol = cleanSymbol(body.symbol)

    const state = await BotState.findOne({ symbol })
    if (!state || state.status !== 'HOLDING') {
      return NextResponse.json({ error: 'No open position' }, { status: 400 })
    }
    state.command = 'SELL_NOW'
    await state.save()

    const engine = await getEngineStatus()
    return NextResponse.json({
      queued: true,
      mode: state.mode,
      engineOnline: engine.online,
      warning: engine.online ? undefined : 'Trading engine is OFFLINE — the sell will happen when it comes back. Sell on Binance yourself if urgent.',
    })
  } catch (e) {
    return errorResponse(e)
  }
}
