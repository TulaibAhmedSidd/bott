import mongoose from "mongoose";

/** The trading engine (worker) writes here every few seconds so the dashboard can show if it is online. */
const EngineHeartbeatSchema = new mongoose.Schema({
  _id: { type: String, default: 'engine' },
  owner: String,
  host: String,
  pid: Number,
  beatAt: Date,
  startedAt: Date,
  symbols: [String],
});

export default mongoose.models.EngineHeartbeat ||
  mongoose.model("EngineHeartbeat", EngineHeartbeatSchema);
