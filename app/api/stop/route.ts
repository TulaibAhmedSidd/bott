export const runtime = "nodejs";

import { NextResponse } from "next/server";
import BotState from "@/app/models/BotState";
import Trade from "@/app/models/Trade";
import connectDB from "@/app/mongodb";
import { cleanSymbol, errorResponse } from "@/app/lib/validate";

/**
 * Stop = no NEW buys. An open position keeps being managed (target / stop-loss) until it closes,
 * unless `closePosition: true` — then the engine market-sells it on its next tick.
 */
export async function POST(req: Request) {
  try {
    await connectDB();
    const body = await req.json().catch(() => ({}));
    const symbol = cleanSymbol(body.symbol);

    const state = await BotState.findOne({ symbol });
    if (!state) return NextResponse.json({ error: "Bot not found" }, { status: 404 });

    state.isRunning = false;
    const holding = state.status === "HOLDING";
    if (holding && body.closePosition) state.command = "SELL_NOW";
    await state.save();

    await Trade.create({ symbol, mode: state.mode, side: "STOP", reason: "USER_ACTION", price: 0, quantity: 0, strategy: state.strategy });

    return NextResponse.json({
      stopped: true,
      symbol,
      positionOpen: holding,
      sellQueued: holding && !!body.closePosition,
    });
  } catch (e) {
    return errorResponse(e);
  }
}
