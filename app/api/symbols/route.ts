export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import connectDB from "@/app/mongodb";
import BotConfig from "@/app/models/BotConfig";
import { getExchange } from "@/app/bot/exchange";
import { errorResponse } from "@/app/lib/validate";

export async function GET() {
  try {
    await connectDB();
    const config = await BotConfig.findOne();
    const exchange = await getExchange(config?.tradingMode || "TESTNET");
    const markets = await exchange.loadMarkets();

    const symbols = Object.keys(markets).filter(
      (s) => s.endsWith("/USDT") && markets[s].spot && markets[s].active
    );
    return NextResponse.json(symbols);
  } catch (e) {
    return errorResponse(e);
  }
}
