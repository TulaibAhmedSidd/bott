/**
 * Time Machine for crypto.
 * Ported idea from the day-trader skill's trader-timemachine (MIT, Jake Schincariol):
 * before risking money, replay the next few hours thousands of times using the coin's OWN past candles
 * from the same time of day, and report the honest odds of hitting the target first vs the stop first.
 * It is a simulation from recent history, NOT a prediction.
 */
import { timeframeToMs } from './exchange'

export interface TimeMachineInput {
  candles: number[][]        // CLOSED candles [ts, o, h, l, c, v], oldest first, many days
  entryPrice: number
  entryTs: number            // ts (ms) of the bar the trade starts after
  timeframe: string
  targetPct: number
  stopPct: number
  feePct: number
  horizonBars: number
  replays?: number
  window?: number            // +- slots of time-of-day to sample from
  seed?: number
}

export interface TimeMachineResult {
  ok: boolean
  error?: string
  replays: number
  seed: number
  horizonBars: number
  daysInPool: number
  targetFirst: number
  stopFirst: number
  neither: number
  green: number
  avgR: number
  medianEndPct: number
  p5EndPct: number
  p95EndPct: number
  breakEven: number          // share of resolved replays that must hit target first to break even
  targetShareOfResolved: number
  edge: number               // targetShareOfResolved - breakEven
  verdict: string
  history: { trades: number; target: number; stop: number; neither: number; avgR: number }
}

function mulberry32(seed: number) {
  let a = seed >>> 0
  return () => {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const pct = (n: number) => Math.round(n * 1000) / 10

export function runTimeMachine(input: TimeMachineInput): TimeMachineResult {
  const replays = input.replays ?? 3000
  const seed = input.seed ?? 19
  const window = input.window ?? 2
  const H = Math.max(1, input.horizonBars)
  const tfMs = timeframeToMs(input.timeframe)
  const slotsPerDay = Math.round(86_400_000 / tfMs)
  const fees = 2 * input.feePct
  const netTarget = input.targetPct - fees
  const netStop = input.stopPct + fees
  const R = netStop > 0 ? netTarget / netStop : 0
  const breakEven = R > 0 ? 1 / (1 + R) : 1

  const empty = (error: string): TimeMachineResult => ({
    ok: false, error, replays: 0, seed, horizonBars: H, daysInPool: 0, targetFirst: 0, stopFirst: 0, neither: 0,
    green: 0, avgR: 0, medianEndPct: 0, p5EndPct: 0, p95EndPct: 0, breakEven, targetShareOfResolved: 0, edge: 0,
    verdict: error, history: { trades: 0, target: 0, stop: 0, neither: 0, avgR: 0 },
  })

  const c = input.candles.filter((x) => x[0] < input.entryTs + tfMs) // never use bars after the entry bar
  if (c.length < slotsPerDay * 5) return empty('Not enough history (need at least 5 days of candles)')

  // 1. Pool: each bar as ratios to the previous close, grouped by time-of-day slot
  const pool: number[][][] = Array.from({ length: slotsPerDay }, () => [])
  for (let i = 1; i < c.length; i++) {
    const prevClose = c[i - 1][4]
    if (!(prevClose > 0) || c[i][0] - c[i - 1][0] !== tfMs) continue // skip gaps
    const slot = Math.floor((c[i][0] % 86_400_000) / tfMs)
    pool[slot].push([c[i][1] / prevClose, c[i][2] / prevClose, c[i][3] / prevClose, c[i][4] / prevClose])
  }
  const startSlot = Math.floor((input.entryTs % 86_400_000) / tfMs)

  const rnd = mulberry32(seed)
  const targetPrice = input.entryPrice * (1 + input.targetPct / 100)
  const stopPrice = input.entryPrice * (1 - input.stopPct / 100)

  let tF = 0, sF = 0, nF = 0, green = 0, sumR = 0
  const ends: number[] = []

  for (let r = 0; r < replays; r++) {
    let price = input.entryPrice
    let outcome: 'T' | 'S' | 'N' = 'N'
    for (let k = 1; k <= H; k++) {
      const slot = (startSlot + k) % slotsPerDay
      const choices: number[][] = []
      for (let w = -window; w <= window; w++) {
        const bucket = pool[(slot + w + slotsPerDay) % slotsPerDay]
        if (bucket.length) choices.push(...bucket.slice(-60)) // recent ~60 days per slot
      }
      if (!choices.length) continue
      const bar = choices[Math.floor(rnd() * choices.length)]
      const low = price * bar[2]
      const high = price * bar[1]
      if (low <= stopPrice) { outcome = 'S'; price = stopPrice; break }   // stop checked first (conservative)
      if (high >= targetPrice) { outcome = 'T'; price = targetPrice; break }
      price = price * bar[3]
    }
    const endPct = (price / input.entryPrice - 1) * 100
    ends.push(endPct)
    if (outcome === 'T') { tF++; sumR += R; green++ }
    else if (outcome === 'S') { sF++; sumR -= 1 }
    else { nF++; sumR += netStop > 0 ? (endPct - fees) / netStop : 0; if (endPct > fees) green++ }
  }

  ends.sort((a, b) => a - b)
  const q = (p: number) => ends[Math.min(ends.length - 1, Math.floor(p * ends.length))]
  const resolved = tF + sF
  const share = resolved > 0 ? tF / resolved : 0
  const edge = share - breakEven

  // 2. History: what really happened on each past day if you entered at this same time of day
  let hT = 0, hS = 0, hN = 0, hR = 0
  for (let i = 0; i < c.length - H - 1; i++) {
    if (Math.floor((c[i][0] % 86_400_000) / tfMs) !== startSlot) continue
    const e = c[i][4]
    const tp = e * (1 + input.targetPct / 100)
    const sl = e * (1 - input.stopPct / 100)
    let res: 'T' | 'S' | 'N' = 'N'
    let last = e
    for (let k = 1; k <= H; k++) {
      const b = c[i + k]
      if (b[3] <= sl) { res = 'S'; break }
      if (b[2] >= tp) { res = 'T'; break }
      last = b[4]
    }
    if (res === 'T') { hT++; hR += R } else if (res === 'S') { hS++; hR -= 1 } else { hN++; hR += netStop > 0 ? ((last / e - 1) * 100 - fees) / netStop : 0 }
  }
  const hTrades = hT + hS + hN

  const points = Math.abs(edge) * 100
  const name = Math.abs(R - 1) < 0.05 ? 'Close to a coin flip' : 'Close to break-even'
  let verdict: string
  if (resolved < replays * 0.1) verdict = 'Most replays hit neither side — the price at the end decides; no clear edge'
  else if (points < 5) verdict = `${name}: target first ${pct(tF / replays)}% vs stop first ${pct(sF / replays)}%`
  else if (points < 15) verdict = edge > 0 ? 'Leans toward the target' : 'Leans toward the stop'
  else verdict = edge > 0 ? 'Strongly toward the target' : 'Strongly toward the stop'

  return {
    ok: true,
    replays,
    seed,
    horizonBars: H,
    daysInPool: Math.round(c.length / slotsPerDay),
    targetFirst: pct(tF / replays),
    stopFirst: pct(sF / replays),
    neither: pct(nF / replays),
    green: pct(green / replays),
    avgR: Math.round((sumR / replays) * 1000) / 1000,
    medianEndPct: Math.round(q(0.5) * 100) / 100,
    p5EndPct: Math.round(q(0.05) * 100) / 100,
    p95EndPct: Math.round(q(0.95) * 100) / 100,
    breakEven: pct(breakEven),
    targetShareOfResolved: pct(share),
    edge: pct(edge),
    verdict,
    history: { trades: hTrades, target: hT, stop: hS, neither: hN, avgR: hTrades ? Math.round((hR / hTrades) * 1000) / 1000 : 0 },
  }
}

/** Download `days` of closed candles with pagination (Binance max 1000 per call). */
export async function fetchHistory(exchange: any, symbol: string, timeframe: string, days: number): Promise<number[][]> {
  const tfMs = timeframeToMs(timeframe)
  const now = Date.now()
  let since = now - days * 86_400_000
  const out: number[][] = []
  for (let guard = 0; guard < 40 && since < now; guard++) {
    const batch: number[][] = await exchange.fetchOHLCV(symbol, timeframe, since, 1000)
    if (!batch?.length) break
    for (const b of batch) if (!out.length || b[0] > out[out.length - 1][0]) out.push(b)
    const lastTs = batch[batch.length - 1][0]
    if (lastTs <= since) break
    since = lastTs + tfMs
    if (batch.length < 1000) break
  }
  return out.filter((b) => b[0] + tfMs <= now)
}

const cache: Record<string, { at: number; candles: number[][] }> = {}

/** History is cached per symbol/timeframe for 30 minutes so the engine does not hammer Binance. */
export async function getHistoryCached(exchange: any, symbol: string, timeframe: string, days: number) {
  const key = `${symbol}_${timeframe}_${days}`
  const hit = cache[key]
  if (hit && Date.now() - hit.at < 30 * 60_000) return hit.candles
  const candles = await fetchHistory(exchange, symbol, timeframe, days)
  cache[key] = { at: Date.now(), candles }
  return candles
}
