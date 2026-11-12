import mongoose from "mongoose";

const TradeSchema = new mongoose.Schema({
  symbol: String,
  mode: { type: String, enum: ['TESTNET', 'LIVE'] },
  side: { type: String, enum: ["BUY", "SELL", "START", "STOP", "ERROR"] },
  strategy: String,
  price: Number,
  entryPrice: Number,
  quantity: Number,
  /** USDT value: cost of a BUY or proceeds of a SELL (before fees) */
  cost: Number,
  /** Fee paid on this order, converted to USDT */
  fee: Number,
  /** Net PnL in USDT after BOTH entry and exit fees (SELL only) */
  pnl: Number,
  /** TARGET, STOP_LOSS, TRAILING_STOP, BREAKEVEN_STOP, TIME_EXIT, EXCHANGE_STOP, MANUAL, ... */
  reason: String,
  orderId: String,
  clientOrderId: String,
  balanceBefore: Number,
  balanceAfter: Number,
  note: String,
  createdAt: { type: Date, default: Date.now },
  endedAt: Date,
});

export default mongoose.models.Trade ||
  mongoose.model("Trade", TradeSchema);
