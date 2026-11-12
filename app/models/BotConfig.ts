import mongoose from "mongoose";

/** Global dashboard settings: current trading mode + last values used in the forms. */
export interface IBotConfig extends mongoose.Document {
  symbol: string;
  tradeUSDT: number;
  dailyTarget: number;   // per-trade take profit %  (name kept for backward compatibility)
  stopLoss: number;      // per-trade stop loss %
  active: boolean;
  tradingMode: 'TESTNET' | 'LIVE';
  strategy: string;
  maxTrades?: number;
  timeframe?: string;
  dailyTargetUSDT?: number;
  dailyMaxLossUSDT?: number;
  useKronosFilter?: boolean;
  kronosMinProb?: number;
  maxHoldMinutes?: number;
  useTimeMachine?: boolean;
  maxLossPerTradeUSDT?: number;
  minRewardRisk?: number;
}

const BotConfigSchema = new mongoose.Schema<IBotConfig>({
  symbol: { type: String, default: "BNB/USDT" },
  tradeUSDT: { type: Number, default: 10 },
  dailyTarget: { type: Number, default: 1 },
  stopLoss: { type: Number, default: 0.5 },
  active: { type: Boolean, default: false },
  tradingMode: { type: String, enum: ['TESTNET', 'LIVE'], default: 'TESTNET' },
  strategy: { type: String, default: 'BOLLINGER_RSI_EMA' },
  maxTrades: Number,
  timeframe: String,
  dailyTargetUSDT: { type: Number, default: 10 },
  dailyMaxLossUSDT: { type: Number, default: 5 },
  useKronosFilter: { type: Boolean, default: false },
  kronosMinProb: Number,
  maxHoldMinutes: Number,
  useTimeMachine: { type: Boolean, default: false },
  maxLossPerTradeUSDT: Number,
  minRewardRisk: Number,
});

export default (mongoose.models.BotConfig as mongoose.Model<IBotConfig>) ||
  mongoose.model<IBotConfig>("BotConfig", BotConfigSchema);
