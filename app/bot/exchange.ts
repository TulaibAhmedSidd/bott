import fs from 'fs'
import path from 'path'

export type Mode = 'TESTNET' | 'LIVE'

const exchanges: Record<string, any> = {}

/** Fee per side in percent. Binance spot default is 0.1% (0.075% when paying with BNB). */
export const FEE_PCT = Number(process.env.FEE_PCT_PER_SIDE || 0.1)

// Read env, falling back to .env.local (some runtimes start before env is loaded).
export function getEnvKey(key: string): string {
  if (process.env[key]) return process.env[key]!

  try {
    const envLocalPath = path.resolve(process.cwd(), '.env.local')
    if (fs.existsSync(envLocalPath)) {
      const content = fs.readFileSync(envLocalPath, 'utf8')
      for (const line of content.split(/\r?\n/)) {
        const match = line.match(/^\s*([\w_]+)\s*=\s*(.*)?\s*$/)
        if (match && match[1] === key) {
          return (match[2] || '').trim().replace(/^['"]|['"]$/g, '')
        }
      }
    }
  } catch {}
  return ''
}

export function getKeys(mode: Mode) {
  const isTest = mode === 'TESTNET'
  const apiKey = isTest
    ? getEnvKey('TEST_BINANCE_API_KEY') || getEnvKey('NEXT_PUBLIC_TEST_BINANCE_API_KEY')
    : getEnvKey('BINANCE_API_KEY') || getEnvKey('NEXT_PUBLIC_BINANCE_API_KEY')
  const secret = isTest
    ? getEnvKey('TEST_BINANCE_API_SECRET') || getEnvKey('NEXT_PUBLIC_TEST_BINANCE_API_SECRET')
    : getEnvKey('BINANCE_API_SECRET') || getEnvKey('NEXT_PUBLIC_BINANCE_API_SECRET')
  return { apiKey, secret }
}

const testOverrides: Partial<Record<Mode, any>> = {}

/** Tests only: replace the Binance client with a fake. Refuses to run in production. */
export function setExchangeForTests(mode: Mode, instance: any) {
  if (process.env.NODE_ENV === 'production') throw new Error('setExchangeForTests is not allowed in production')
  testOverrides[mode] = instance
}

export async function getExchange(mode: Mode) {
  if (mode !== 'TESTNET' && mode !== 'LIVE') {
    throw new Error(`Unknown trading mode: ${mode}`)
  }
  if (testOverrides[mode]) return testOverrides[mode]
  const { apiKey, secret } = getKeys(mode)

  const cacheKey = `${mode}_${apiKey.slice(0, 8)}`
  if (exchanges[cacheKey]) return exchanges[cacheKey]

  const ccxt = await import('ccxt')

  const instance = new ccxt.binance({
    apiKey,
    secret,
    enableRateLimit: true,
    options: {
      defaultType: 'spot',
      fetchMarkets: ['spot'], // only spot: faster, and futures endpoints are geo-blocked in many regions
      adjustForTimeDifference: true,
      recvWindow: 10000,
    },
  })

  if (mode === 'TESTNET') {
    instance.setSandboxMode(true)
  }

  try {
    await instance.loadMarkets()
  } catch (e) {
    console.warn(`[EXCHANGE] loadMarkets warning for ${mode}:`, (e as any)?.message)
  }

  exchanges[cacheKey] = instance
  return instance
}

export function splitSymbol(symbol: string) {
  const [base, quote] = symbol.split('/')
  return { base, quote: quote || 'USDT' }
}

/** Truncate an amount to the market's step size (ccxt truncates, never rounds up). */
export function formatOrderAmount(exchange: any, symbol: string, rawQty: number): number {
  try {
    if (typeof exchange.amountToPrecision === 'function') {
      return parseFloat(exchange.amountToPrecision(symbol, rawQty))
    }
  } catch (e) {
    // amountToPrecision throws when the amount is below the minimum step
    return 0
  }
  return Math.floor(rawQty * 1e5) / 1e5
}

export function formatPrice(exchange: any, symbol: string, price: number): number {
  try {
    return parseFloat(exchange.priceToPrecision(symbol, price))
  } catch {
    return price
  }
}

/** Minimum order value in quote currency (Binance NOTIONAL / MIN_NOTIONAL filter). Defaults to 5 USDT. */
export function minNotional(exchange: any, symbol: string): number {
  const m = exchange.markets?.[symbol]
  return Number(m?.limits?.cost?.min) || 5
}

export function timeframeToMs(tf: string): number {
  const n = parseInt(tf, 10)
  const unit = tf.replace(String(n), '')
  const mult: Record<string, number> = { m: 60_000, h: 3_600_000, d: 86_400_000 }
  return n * (mult[unit] || 60_000)
}

/** Only fully closed candles. Binance returns the still-forming candle last; strategies must not use it. */
export function closedCandles(candles: any[], timeframe: string, now = Date.now()): any[] {
  const tfMs = timeframeToMs(timeframe)
  return candles.filter((c) => Array.isArray(c) && typeof c[0] === 'number' && c[0] + tfMs <= now)
}

/**
 * Total fee of an order converted to quote currency (USDT), plus the part that was taken
 * out of the BASE coin (that part reduces the coins you actually received).
 */
export async function orderFees(exchange: any, symbol: string, order: any): Promise<{ feeQuote: number; feeBase: number; estimated: boolean }> {
  const { base, quote } = splitSymbol(symbol)
  const price = Number(order?.average || order?.price) || 0
  const fees: any[] = Array.isArray(order?.fees) && order.fees.length ? order.fees : order?.fee ? [order.fee] : []

  let feeQuote = 0
  let feeBase = 0
  let known = false

  for (const f of fees) {
    const cost = Number(f?.cost)
    if (!f?.currency || !Number.isFinite(cost)) continue
    known = true
    if (f.currency === quote) {
      feeQuote += cost
    } else if (f.currency === base) {
      feeBase += cost
      feeQuote += cost * price
    } else {
      // Usually BNB when "pay fees with BNB" is on
      try {
        const t = await exchange.fetchTicker(`${f.currency}/${quote}`)
        feeQuote += cost * (Number(t?.last) || 0)
      } catch {
        feeQuote += (Number(order?.cost) || 0) * (FEE_PCT / 100)
      }
    }
  }

  if (!known) {
    // Exchange did not report fees (testnet often does this) → assume standard fee, charged in quote.
    feeQuote = (Number(order?.cost) || 0) * (FEE_PCT / 100)
  }

  return { feeQuote, feeBase, estimated: !known }
}

export function newClientOrderId(prefix: string) {
  // Binance allows up to 36 chars: letters, digits, - and _
  const rand = Math.random().toString(36).slice(2, 10)
  return `${prefix}_${Date.now().toString(36)}_${rand}`.slice(0, 36)
}

export function isOrderNotFound(err: any) {
  const name = err?.constructor?.name || ''
  const msg = String(err?.message || '')
  return name === 'OrderNotFound' || /-2013|Order does not exist/i.test(msg)
}
