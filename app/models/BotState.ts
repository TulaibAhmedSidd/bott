import mongoose from "mongoose";

export type TradingMode = 'TESTNET' | 'LIVE'
export type BotStatus = 'IDLE' | 'BUYING' | 'HOLDING' | 'SELLING' | 'STOPPED'

export interface KronosSnapshot {
  lastTs?: number
  at?: Date
  probTargetFirst?: number
  probUp?: number
  expectedReturnPct?: number
  horizonMinutes?: number
  model?: string
  error?: string
}

export interface IBotState extends mongoose.Document {
  symbol: string;
  /** Exchange account this bot (and its open position) belongs to. Never changes while a position is open. */
  mode: TradingMode;
  status: BotStatus;
  indicatorValue?: string;
  /** true = allowed to open NEW positions. An open position is always managed until it is closed. */
  isRunning?: boolean;

  // Strategy settings
  strategy: string;
  timeframe?: string;
  tradeUSDT?: number;
  targetPct?: number;
  stopLossPct?: number;
  maxTrades?: number;
  maxHoldMinutes?: number;
  useKronosFilter?: boolean;
  kronosMinProb?: number;
  useTimeMachine?: boolean;

  // Daily risk limits (USDT, after fees)
  dailyTargetUSDT?: number;
  dailyMaxLossUSDT?: number;
  maxLossPerTradeUSDT?: number;
  minRewardRisk?: number;
  lastRisk?: any;
  timeMachine?: any;

  // Open position
  entryPrice?: number;
  quantity?: number;
  /** USDT spent on the position including fees */
  entryCost?: number;
  entryTime?: Date;
  peakPrice?: number;
  safetyStopOrderId?: string;
  safetyStopPrice?: number;

  // Pending order (crash recovery)
  pendingClientOrderId?: string;
  pendingReason?: string;

  /** Command from dashboard, executed by the engine: SELL_NOW */
  command?: string | null;

  // PnL
  exitPrice?: number;
  realizedPnL: number;
  dailyPnL: number;
  dailyFees: number;
  tradeCount: number;
  lastReset?: string;
  pausedReason?: string | null;
  pausedDay?: string | null;
  cooldownUntil?: Date | null;
  consecutiveLosses: number;

  lastPrice?: number;
  lastError?: string | null;
  lastErrorAt?: Date | null;
  kronos?: KronosSnapshot;

  // Engine lease (only one engine process may trade a symbol)
  lockOwner?: string | null;
  lockUntil?: Date | null;

  updatedAt: Date;
}

const BotStateSchema = new mongoose.Schema<IBotState>({
  symbol: { type: String, required: true, unique: true },
  mode: { type: String, enum: ['TESTNET', 'LIVE'], default: 'TESTNET' },
  status: {
    type: String,
    enum: ["IDLE", "BUYING", "HOLDING", "SELLING", "STOPPED"],
    default: "IDLE",
  },
  indicatorValue: String,
  isRunning: { type: Boolean, default: false },

  strategy: { type: String, default: 'BOLLINGER_RSI_EMA' },
  timeframe: String,
  tradeUSDT: Number,
  targetPct: Number,
  stopLossPct: Number,
  maxTrades: Number,
  maxHoldMinutes: Number,
  useKronosFilter: { type: Boolean, default: false },
  kronosMinProb: Number,
  useTimeMachine: { type: Boolean, default: false },

  dailyTargetUSDT: Number,
  dailyMaxLossUSDT: Number,
  maxLossPerTradeUSDT: Number,
  minRewardRisk: Number,
  lastRisk: { type: mongoose.Schema.Types.Mixed },
  timeMachine: { type: mongoose.Schema.Types.Mixed },

  entryPrice: Number,
  quantity: Number,
  entryCost: Number,
  entryTime: Date,
  peakPrice: Number,
  safetyStopOrderId: String,
  safetyStopPrice: Number,

  pendingClientOrderId: String,
  pendingReason: String,

  command: { type: String, default: null },

  exitPrice: Number,
  realizedPnL: { type: Number, default: 0 },
  dailyPnL: { type: Number, default: 0 },
  dailyFees: { type: Number, default: 0 },
  tradeCount: { type: Number, default: 0 },
  lastReset: String,
  pausedReason: { type: String, default: null },
  pausedDay: { type: String, default: null },
  cooldownUntil: { type: Date, default: null },
  consecutiveLosses: { type: Number, default: 0 },

  lastPrice: Number,
  lastError: { type: String, default: null },
  lastErrorAt: { type: Date, default: null },
  kronos: { type: mongoose.Schema.Types.Mixed },

  lockOwner: { type: String, default: null },
  lockUntil: { type: Date, default: null },
}, { timestamps: { createdAt: true, updatedAt: 'updatedAt' } });

export default (mongoose.models.BotState as mongoose.Model<IBotState>) ||
  mongoose.model<IBotState>("BotState", BotStateSchema);
