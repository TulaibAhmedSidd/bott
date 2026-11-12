/**
 * Client for the Kronos forecasting service (kronos-service/, Python).
 * Kronos (MIT, shiyu-coder/Kronos) is a foundation model trained on candlesticks from 45+ exchanges.
 * We send closed candles, it samples many possible future paths and returns probabilities.
 */
import { getEnvKey } from './exchange'

export interface KronosForecast {
  ok: boolean
  model?: string
  last_ts?: number
  last_close?: number
  horizon_minutes?: number
  samples?: number
  expected_return_pct?: number
  median_return_pct?: number
  p10_return_pct?: number
  p90_return_pct?: number
  prob_up?: number
  prob_target_first?: number
  prob_stop_first?: number
  mean_path?: { ts: number; open: number; high: number; low: number; close: number }[]
  elapsed_ms?: number
  error?: string
}

export function kronosUrl() {
  return (getEnvKey('KRONOS_URL') || 'http://127.0.0.1:8008').replace(/\/+$/, '')
}

function headers() {
  const h: Record<string, string> = { 'Content-Type': 'application/json' }
  const key = getEnvKey('KRONOS_API_KEY')
  if (key) h['X-Kronos-Key'] = key
  return h
}

export async function kronosHealth(timeoutMs = 5000): Promise<{ ok: boolean; model?: string; error?: string }> {
  try {
    const res = await fetch(`${kronosUrl()}/health`, { signal: AbortSignal.timeout(timeoutMs), cache: 'no-store' })
    return await res.json()
  } catch (e: any) {
    return { ok: false, error: e?.message || 'Kronos service unreachable' }
  }
}

export async function kronosForecast(params: {
  candles: number[][]
  timeframeMinutes: number
  predLen?: number
  samples?: number
  targetPct: number
  stopPct: number
  feePct: number
  timeoutMs?: number
}): Promise<KronosForecast> {
  try {
    const res = await fetch(`${kronosUrl()}/forecast`, {
      method: 'POST',
      headers: headers(),
      cache: 'no-store',
      signal: AbortSignal.timeout(params.timeoutMs ?? 60_000),
      body: JSON.stringify({
        candles: params.candles.map((c) => c.slice(0, 6)),
        timeframe_minutes: params.timeframeMinutes,
        pred_len: params.predLen ?? 8,
        samples: params.samples ?? 16,
        target_pct: params.targetPct,
        stop_pct: params.stopPct,
        fee_pct: params.feePct,
      }),
    })
    const data = await res.json().catch(() => ({ ok: false, error: `HTTP ${res.status}` }))
    if (!res.ok) return { ok: false, error: data?.error || `HTTP ${res.status}` }
    return data
  } catch (e: any) {
    return { ok: false, error: e?.message || 'Kronos service unreachable' }
  }
}

/** KRONOS_AI entry rule: enough paths reach the target before the stop AND the average path beats fees. */
export function kronosSaysBuy(f: KronosForecast, minProb: number, feePct: number) {
  if (!f.ok) return false
  return (f.prob_target_first ?? 0) >= minProb && (f.expected_return_pct ?? 0) > 2 * feePct
}
