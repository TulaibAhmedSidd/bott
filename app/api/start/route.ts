export const runtime = "nodejs";

import { NextResponse } from "next/server";
import BotState from "@/app/models/BotState";
import BotConfig from "@/app/models/BotConfig";
import Trade from "@/app/models/Trade";
import connectDB from "@/app/mongodb";
import { cleanSymbol, errorResponse } from "@/app/lib/validate";
import { getEngineStatus } from "@/app/lib/engineStatus";
import { liveTradingAllowed } from "@/app/bot/risk";

/**
 * Marks a bot as running. The engine (worker or ENGINE_IN_WEB) picks it up within ~5 seconds.
 * This route never places orders itself.
 */
export async function POST(req: Request) {
  try {
    await connectDB();
    const body = await req.json().catch(() => ({}));

    const config = (await BotConfig.findOne()) || (await BotConfig.create({}));
    const symbol = cleanSymbol(body.symbol || config.symbol);
    const mode = config.tradingMode || "TESTNET";

    if (mode === "LIVE" && !liveTradingAllowed()) {
      return NextResponse.json(
        { error: "LIVE trading is switched off on the server. Set ALLOW_LIVE_TRADING=true in the server env to allow real-money trading." },
        { status: 403 }
      );
    }

    let state = await BotState.findOne({ symbol });
    if (state && state.status !== "IDLE" && (state.status as string) !== "STOPPED" && state.mode !== mode) {
      return NextResponse.json(
        { error: `${symbol} has an open ${state.mode} position. Close it before starting this coin in ${mode}.` },
        { status: 409 }
      );
    }

    const settings = {
      tradeUSDT: config.tradeUSDT || 10,
      targetPct: config.dailyTarget || 1,
      stopLossPct: config.stopLoss || 0.5,
      strategy: config.strategy || "BOLLINGER_RSI_EMA",
      maxTrades: config.maxTrades,
      timeframe: config.timeframe,
      dailyTargetUSDT: config.dailyTargetUSDT ?? 10,
      dailyMaxLossUSDT: config.dailyMaxLossUSDT ?? 5,
      maxLossPerTradeUSDT: config.maxLossPerTradeUSDT,
      minRewardRisk: config.minRewardRisk,
      useKronosFilter: !!config.useKronosFilter,
      useTimeMachine: !!config.useTimeMachine,
      kronosMinProb: config.kronosMinProb,
      maxHoldMinutes: config.maxHoldMinutes,
    };

    if (!state) {
      state = await BotState.create({ symbol, mode, status: "IDLE", isRunning: true, ...settings });
    } else {
      state.set(settings);
      state.isRunning = true;
      if (state.status === "IDLE" || (state.status as string) === "STOPPED") {
        state.status = "IDLE";
        state.mode = mode;
      }
      await state.save();
    }

    await Trade.create({ symbol, mode: state.mode, side: "START", reason: "USER_ACTION", price: 0, quantity: 0, strategy: state.strategy });

    const engine = await getEngineStatus();
    return NextResponse.json({
      started: true,
      symbol,
      mode: state.mode,
      engineOnline: engine.online,
      warning: engine.online ? undefined : "Trading engine is OFFLINE — the bot will not trade until the worker / ENGINE_IN_WEB server is running.",
    });
  } catch (e) {
    return errorResponse(e);
  }
}
