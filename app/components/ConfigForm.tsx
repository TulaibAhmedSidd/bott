"use client";

import { useState } from "react";
import { launchBot } from "@/app/lib/launchBot";

const InputField = ({ label, value, onChange, type = "text", placeholder, hint }: any) => (
    <div className="space-y-1">
        <label className="text-xs font-semibold text-zinc-400 uppercase tracking-wider">
            {label}
        </label>
        <input
            type={type}
            inputMode={type === "number" ? "decimal" : undefined}
            className="w-full bg-black/50 border border-zinc-700 focus:border-orange-500 rounded-lg px-3 py-2 text-white outline-none transition-all focus:ring-1 focus:ring-orange-500 font-mono text-base sm:text-sm"
            value={value}
            onChange={onChange}
            placeholder={placeholder}
        />
        {hint && <p className="text-[10px] text-zinc-500">{hint}</p>}
    </div>
);

const SelectField = ({ label, value, onChange, options }: any) => (
    <div className="space-y-1">
        <label className="text-xs font-semibold text-zinc-400 uppercase tracking-wider">
            {label}
        </label>
        <select
            className="w-full bg-black/50 border border-zinc-700 focus:border-orange-500 rounded-lg px-3 py-2 text-white outline-none transition-all focus:ring-1 focus:ring-orange-500 appearance-none text-base sm:text-sm"
            value={value}
            onChange={onChange}
        >
            {options.map((opt: string) => (
                <option key={opt} value={opt}>
                    {opt}
                </option>
            ))}
        </select>
    </div>
);

const Toggle = ({ label, hint, checked, onChange }: any) => (
    <label className="flex items-start gap-3 bg-black/30 border border-zinc-800 rounded-lg p-3 cursor-pointer">
        <input type="checkbox" className="mt-1 w-4 h-4 accent-orange-500" checked={checked} onChange={(e) => onChange(e.target.checked)} />
        <span>
            <span className="block text-sm font-bold text-white">{label}</span>
            <span className="block text-[11px] text-zinc-400">{hint}</span>
        </span>
    </label>
);

export default function ConfigForm({
    onSaved,
    availableUsdt = 0
}: {
    onSaved: () => void;
    availableUsdt?: number;
}) {
    const [form, setForm] = useState({
        symbol: "BNB/USDT",
        tradeUSDT: 10,
        dailyTarget: 1,
        stopLoss: 0.6,
        strategy: "BOLLINGER_RSI_EMA",
        dailyTargetUSDT: 10,
        dailyMaxLossUSDT: 5,
        maxLossPerTradeUSDT: "" as number | "",
        maxTrades: "" as number | "",
        useKronosFilter: false,
        useTimeMachine: false,
    });
    const [busy, setBusy] = useState(false);

    const fees = 0.2;
    const netTarget = form.dailyTarget - fees;
    const netStop = form.stopLoss + fees;
    const breakEven = netTarget > 0 ? Math.round((netStop / (netTarget + netStop)) * 100) : 100;

    const start = async () => {
        setBusy(true);
        try {
            await launchBot({
                ...form,
                maxLossPerTradeUSDT: form.maxLossPerTradeUSDT === "" ? undefined : form.maxLossPerTradeUSDT,
                maxTrades: form.maxTrades === "" ? undefined : form.maxTrades,
            });
            onSaved();
        } catch (e: any) {
            alert(e?.message || "Error starting bot.");
        } finally {
            setBusy(false);
        }
    };

    return (
        <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <SelectField
                    label="Trading Pair"
                    value={form.symbol}
                    onChange={(e: any) => setForm({ ...form, symbol: e.target.value })}
                    options={["BNB/USDT", "BTC/USDT", "ETH/USDT", "XRP/USDT", "SOL/USDT", "ADA/USDT"]}
                />
                <SelectField
                    label="Strategy"
                    value={form.strategy}
                    onChange={(e: any) => setForm({ ...form, strategy: e.target.value })}
                    options={["BOLLINGER_RSI_EMA", "VWAP", "TREND_MOMENTUM", "RSI", "MACD", "BOLLINGER", "DAILY_PCT", "KRONOS_AI"]}
                />
            </div>

            <div>
                <div className="flex justify-between items-center mb-1">
                    <label className="text-xs font-semibold text-zinc-400 uppercase tracking-wider">
                        Trade Size (USDT)
                    </label>
                    <div className="text-[11px] font-mono flex items-center gap-1.5">
                        <span className="text-zinc-500">Available:</span>
                        <span className="text-emerald-400 font-bold">${availableUsdt.toFixed(2)} USDT</span>
                    </div>
                </div>
                <input
                    type="number"
                    inputMode="decimal"
                    min={6}
                    value={form.tradeUSDT}
                    onChange={(e: any) => setForm({ ...form, tradeUSDT: +e.target.value })}
                    className="w-full bg-black/50 border border-zinc-700 focus:border-orange-500 rounded-lg px-3 py-2 text-white outline-none font-mono text-base sm:text-sm"
                />
            </div>

            <div className="grid grid-cols-2 gap-4">
                <InputField
                    label="Take Profit (%)"
                    type="number"
                    value={form.dailyTarget}
                    onChange={(e: any) => setForm({ ...form, dailyTarget: +e.target.value })}
                    hint={`≈ ${netTarget.toFixed(2)}% after fees`}
                />
                <InputField
                    label="Stop Loss (%)"
                    type="number"
                    value={form.stopLoss}
                    onChange={(e: any) => setForm({ ...form, stopLoss: +e.target.value })}
                    hint={`≈ ${netStop.toFixed(2)}% after fees`}
                />
            </div>
            <p className="text-[11px] text-amber-300 bg-amber-950/30 border border-amber-900/40 rounded-lg p-2">
                With these numbers you need about <b>{breakEven}%</b> winning trades just to break even (fees 0.1% each side).
            </p>

            <div className="border-t border-zinc-800 pt-4 space-y-3">
                <h3 className="text-sm font-bold text-orange-400">🛡 Daily risk limits</h3>
                <div className="grid grid-cols-2 gap-4">
                    <InputField label="Daily profit target (USDT)" type="number" value={form.dailyTargetUSDT}
                        onChange={(e: any) => setForm({ ...form, dailyTargetUSDT: +e.target.value })}
                        hint="Stops new buys for the day when reached" />
                    <InputField label="Daily max loss (USDT)" type="number" value={form.dailyMaxLossUSDT}
                        onChange={(e: any) => setForm({ ...form, dailyMaxLossUSDT: +e.target.value })}
                        hint="Stops new buys for the day when lost" />
                    <InputField label="Max loss per trade (USDT)" type="number" value={form.maxLossPerTradeUSDT}
                        placeholder="optional"
                        onChange={(e: any) => setForm({ ...form, maxLossPerTradeUSDT: e.target.value === "" ? "" : +e.target.value })}
                        hint="Shrinks trade size so the stop never loses more" />
                    <InputField label="Max trades per day" type="number" value={form.maxTrades}
                        placeholder="optional"
                        onChange={(e: any) => setForm({ ...form, maxTrades: e.target.value === "" ? "" : +e.target.value })} />
                </div>
            </div>

            <div className="border-t border-zinc-800 pt-4 space-y-2">
                <h3 className="text-sm font-bold text-orange-400">🔮 Extra AI checks before every buy</h3>
                <Toggle
                    label="Kronos AI filter"
                    hint="Skip a buy unless the Kronos model says price is more likely to go up. Needs the Kronos service running."
                    checked={form.useKronosFilter}
                    onChange={(v: boolean) => setForm({ ...form, useKronosFilter: v })}
                />
                <Toggle
                    label="Time Machine check"
                    hint="Replays the next hour 2,000 times from this coin's last 30 days. Skips the buy if the odds are against you."
                    checked={form.useTimeMachine}
                    onChange={(v: boolean) => setForm({ ...form, useTimeMachine: v })}
                />
            </div>

            <button
                onClick={start}
                disabled={busy}
                className="w-full bg-gradient-to-r from-orange-500 to-amber-500 hover:from-orange-600 hover:to-amber-600 text-black font-bold py-3 px-4 rounded-xl transition duration-200 mt-2 shadow-lg shadow-orange-950/40 cursor-pointer disabled:opacity-50"
            >
                {busy ? "Starting…" : "🚀 Save & Launch Custom Bot"}
            </button>
        </div>
    );
}
