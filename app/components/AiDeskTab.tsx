"use client";

import { useEffect, useState } from "react";
import { launchBot } from "@/app/lib/launchBot";

const PAIRS = ["BTC/USDT", "ETH/USDT", "BNB/USDT", "SOL/USDT", "XRP/USDT"];
const pct = (n?: number) => (typeof n === "number" ? `${Math.round(n * 1000) / 10}%` : "—");
const num = (n?: number, d = 2) => (typeof n === "number" ? n.toFixed(d) : "—");

function Stat({ label, value, tone = "text-white" }: { label: string; value: string; tone?: string }) {
  return (
    <div className="bg-black/40 border border-zinc-800 rounded-lg p-2.5">
      <div className="text-[10px] text-zinc-500 uppercase font-bold">{label}</div>
      <div className={`font-mono font-bold text-sm mt-0.5 ${tone}`}>{value}</div>
    </div>
  );
}

export default function AiDeskTab({ onSaved, availableUsdt = 0 }: { onSaved: () => void; availableUsdt?: number }) {
  const [symbol, setSymbol] = useState("BTC/USDT");
  const [tradeUSDT, setTradeUSDT] = useState(20);
  const [target, setTarget] = useState(1.2);
  const [stop, setStop] = useState(0.8);
  const [hold, setHold] = useState(120);
  const [minProb, setMinProb] = useState(0.55);
  const [useTM, setUseTM] = useState(true);

  const [health, setHealth] = useState<any>(null);
  const [kronos, setKronos] = useState<any>(null);
  const [tm, setTm] = useState<any>(null);
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/kronos?health=1").then((r) => r.json()).then(setHealth).catch(() => setHealth({ ok: false }));
  }, []);

  const q = () => `symbol=${encodeURIComponent(symbol)}&target=${target}&stop=${stop}&hold=${hold}&minProb=${minProb}&usdt=${tradeUSDT}&tf=15m`;

  const askKronos = async () => {
    setBusy("kronos");
    try {
      const r = await fetch(`/api/kronos?${q()}`).then((r) => r.json());
      setKronos(r);
    } finally {
      setBusy(null);
    }
  };

  const runTM = async () => {
    setBusy("tm");
    try {
      const r = await fetch(`/api/timemachine?${q()}`).then((r) => r.json());
      setTm(r);
    } finally {
      setBusy(null);
    }
  };

  const start = async () => {
    setBusy("start");
    try {
      await launchBot({
        symbol,
        strategy: "KRONOS_AI",
        timeframe: "15m",
        tradeUSDT,
        dailyTarget: target,
        stopLoss: stop,
        maxHoldMinutes: hold,
        kronosMinProb: minProb,
        useTimeMachine: useTM,
      });
      onSaved();
    } catch (e: any) {
      alert(e?.message || "Could not start");
    } finally {
      setBusy(null);
    }
  };

  const f = kronos?.forecast;
  const t = tm?.timeMachine;
  const risk = tm?.risk;

  return (
    <div className="space-y-5">
      <div className="bg-zinc-900/60 border border-zinc-800 rounded-xl p-4 text-xs text-zinc-300 space-y-1">
        <div className="font-bold text-orange-400 text-sm">🔮 AI Desk — look before you risk a dollar</div>
        <p><b>Kronos</b> is an open-source AI model trained on candles from 45+ exchanges. It draws 16 possible futures for the next {hold} minutes and counts how many hit your target before your stop.</p>
        <p><b>Time Machine</b> replays the next {hold} minutes 5,000 times using this coin&apos;s own last 30 days at the same time of day, and shows what really happened on each past day.</p>
        <p className="text-amber-300">Both are estimates from history, not promises. Fees (0.2% per round trip) are included.</p>
        <p>
          Kronos service:{" "}
          {health === null ? "checking…" : health.ok ? <span className="text-emerald-400 font-bold">online ({health.model})</span> : <span className="text-rose-400 font-bold">offline — start kronos-service (see README)</span>}
        </p>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        <label className="text-[11px] text-zinc-400 font-bold uppercase space-y-1">
          <span>Coin</span>
          <select value={symbol} onChange={(e) => setSymbol(e.target.value)} className="w-full bg-black/50 border border-zinc-700 rounded-lg px-2 py-2 text-white text-base sm:text-sm">
            {PAIRS.map((p) => <option key={p}>{p}</option>)}
          </select>
        </label>
        {[
          ["Trade USDT", tradeUSDT, setTradeUSDT],
          ["Target %", target, setTarget],
          ["Stop %", stop, setStop],
          ["Hold minutes", hold, setHold],
          ["Kronos min prob", minProb, setMinProb],
        ].map(([label, val, set]: any) => (
          <label key={label} className="text-[11px] text-zinc-400 font-bold uppercase space-y-1">
            <span>{label}</span>
            <input type="number" inputMode="decimal" value={val} step="any" onChange={(e) => set(+e.target.value)}
              className="w-full bg-black/50 border border-zinc-700 rounded-lg px-2 py-2 text-white font-mono text-base sm:text-sm" />
          </label>
        ))}
      </div>
      <div className="text-[11px] text-zinc-500">Available: ${availableUsdt.toFixed(2)} USDT</div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <button onClick={askKronos} disabled={!!busy} className="py-3 rounded-xl font-bold bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50">
          {busy === "kronos" ? "Kronos is thinking… (up to ~30s)" : "🔮 Ask Kronos"}
        </button>
        <button onClick={runTM} disabled={!!busy} className="py-3 rounded-xl font-bold bg-sky-700 hover:bg-sky-600 disabled:opacity-50">
          {busy === "tm" ? "Replaying…" : "⏳ Run Time Machine + Risk check"}
        </button>
      </div>

      {kronos && (
        <div className="bg-zinc-900/70 border border-indigo-900/60 rounded-xl p-4 space-y-3">
          <div className="font-bold text-indigo-300">Kronos forecast — {kronos.symbol} next {f?.horizon_minutes ?? hold} min</div>
          {kronos.error || !f?.ok ? (
            <p className="text-rose-400 text-sm">{kronos.error || f?.error}</p>
          ) : (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                <Stat label="Target before stop" value={pct(f.prob_target_first)} tone="text-emerald-400" />
                <Stat label="Stop before target" value={pct(f.prob_stop_first)} tone="text-rose-400" />
                <Stat label="Ends up (after fees)" value={pct(f.prob_up)} />
                <Stat label="Avg expected move" value={`${num(f.expected_return_pct)}%`} />
                <Stat label="Worst 10% of paths" value={`${num(f.p10_return_pct)}%`} />
                <Stat label="Best 10% of paths" value={`${num(f.p90_return_pct)}%`} />
                <Stat label="Paths sampled" value={String(f.samples ?? "—")} />
                <Stat label="Time" value={`${Math.round((f.elapsed_ms || 0) / 100) / 10}s`} />
              </div>
              <p className={`text-sm font-bold ${kronos.wouldBuy ? "text-emerald-400" : "text-zinc-400"}`}>
                {kronos.wouldBuy ? "✅ The KRONOS_AI bot WOULD buy now." : `⏸ The KRONOS_AI bot would NOT buy now (needs ≥ ${Math.round(minProb * 100)}% target-first and a positive average after fees).`}
              </p>
            </>
          )}
        </div>
      )}

      {tm && (
        <div className="bg-zinc-900/70 border border-sky-900/60 rounded-xl p-4 space-y-3">
          <div className="font-bold text-sky-300">Time Machine — {tm.symbol} from ${num(tm.entryPrice, 4)}</div>
          {tm.error || !t?.ok ? (
            <p className="text-rose-400 text-sm">{tm.error || t?.error}</p>
          ) : (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                <Stat label="Target first" value={`${t.targetFirst}%`} tone="text-emerald-400" />
                <Stat label="Stop first" value={`${t.stopFirst}%`} tone="text-rose-400" />
                <Stat label="Neither" value={`${t.neither}%`} />
                <Stat label="Average R" value={String(t.avgR)} tone={t.avgR >= 0 ? "text-emerald-400" : "text-rose-400"} />
                <Stat label="Needed to break even" value={`${t.breakEven}%`} />
                <Stat label="Got (of resolved)" value={`${t.targetShareOfResolved}%`} />
                <Stat label="End move 5%–95%" value={`${t.p5EndPct}% … ${t.p95EndPct}%`} />
                <Stat label="Days in pool" value={String(t.daysInPool)} />
              </div>
              <p className="text-sm font-bold text-white">{t.verdict}</p>
              <p className="text-xs text-zinc-400">
                History: on {t.history.trades} past days at this time → {t.history.target} target, {t.history.stop} stop, {t.history.neither} neither (avg R {t.history.avgR}). Seed {t.seed}, {t.replays} replays.
              </p>
            </>
          )}
          {risk && (
            <div className={`rounded-lg p-3 text-xs border ${risk.pass ? "border-emerald-800 bg-emerald-950/30" : "border-rose-800 bg-rose-950/30"}`}>
              <div className="font-bold">{risk.pass ? "✅ Risk check: PASS" : "⛔ Risk check: BLOCK"}</div>
              <div>Size ${num(risk.sizedUSDT)} · worst-case loss ${num(risk.maxLossUSDT)} · reward:risk {risk.rewardRisk} · break-even win rate {Math.round(risk.breakEvenWinRate * 100)}%</div>
              {risk.reasons.map((r: string) => <div key={r} className="text-rose-300">• {r}</div>)}
              {risk.warnings.map((w: string) => <div key={w} className="text-amber-300">• {w}</div>)}
            </div>
          )}
        </div>
      )}

      <div className="border-t border-zinc-800 pt-4 space-y-3">
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={useTM} onChange={(e) => setUseTM(e.target.checked)} className="w-4 h-4 accent-orange-500" />
          Also require a good Time Machine result before every buy
        </label>
        <button onClick={start} disabled={!!busy} className="w-full py-3 rounded-xl font-black text-black bg-gradient-to-r from-orange-500 to-amber-500 disabled:opacity-50">
          {busy === "start" ? "Starting…" : `🚀 Start KRONOS_AI bot on ${symbol}`}
        </button>
        <p className="text-[11px] text-zinc-500">
          The bot checks Kronos once per closed 15-minute candle, buys only when the odds pass, places a real stop-loss on Binance, and sells at target, stop, or after {hold} minutes.
        </p>
      </div>
    </div>
  );
}
