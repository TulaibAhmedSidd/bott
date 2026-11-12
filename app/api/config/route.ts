export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import connectDB from "@/app/mongodb";
import BotConfig from "@/app/models/BotConfig";
import BotState from "@/app/models/BotState";
import { cleanMode, cleanSettings, cleanSymbol, errorResponse } from "@/app/lib/validate";
import { liveTradingAllowed } from "@/app/bot/risk";
import { FEE_PCT } from "@/app/bot/exchange";

export async function GET() {
  try {
    await connectDB();
    const config = (await BotConfig.findOne()) || (await BotConfig.create({}));
    return NextResponse.json({ ...config.toObject(), liveTradingAllowed: liveTradingAllowed(), feePct: FEE_PCT });
  } catch (e) {
    return errorResponse(e);
  }
}

export async function POST(req: Request) {
  try {
    await connectDB();
    const body = await req.json().catch(() => ({}));

    const settings = cleanSettings(body);
    const config = (await BotConfig.findOne()) || (await BotConfig.create({}));

    if (body.tradingMode !== undefined) config.tradingMode = cleanMode(body.tradingMode);
    if (body.symbol !== undefined) config.symbol = cleanSymbol(body.symbol);
    config.set(settings);
    await config.save();

    // Push the settings to that coin's bot record so the engine uses them.
    if (body.symbol) {
      const stateSettings: Record<string, any> = { ...settings };
      if ("dailyTarget" in stateSettings) { stateSettings.targetPct = stateSettings.dailyTarget; delete stateSettings.dailyTarget; }
      if ("stopLoss" in stateSettings) { stateSettings.stopLossPct = stateSettings.stopLoss; delete stateSettings.stopLoss; }
      await BotState.findOneAndUpdate(
        { symbol: config.symbol },
        {
          $set: stateSettings,
          $setOnInsert: { status: "IDLE", realizedPnL: 0, dailyPnL: 0, isRunning: false, mode: config.tradingMode },
        },
        { upsert: true, new: true }
      );
    }

    return NextResponse.json({ ...config.toObject(), liveTradingAllowed: liveTradingAllowed(), feePct: FEE_PCT });
  } catch (e) {
    return errorResponse(e);
  }
}
