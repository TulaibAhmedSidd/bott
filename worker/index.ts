/**
 * Standalone 24/7 trading engine.
 *   npm run worker
 * Uses the SAME engine as the dashboard (app/bot/engine.ts). It also serves GET /health so it can run
 * as a free Render "Web Service" and be kept awake by pings.
 */
import './env'
import http from 'http'
import { startEngine, activeSymbols, ENGINE_OWNER } from '../app/bot/engine'

const port = Number(process.env.PORT || 8080)

http
  .createServer((req, res) => {
    if (req.url === '/health' || req.url === '/api/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ ok: true, engine: ENGINE_OWNER, symbols: activeSymbols(), at: new Date().toISOString() }))
      return
    }
    res.writeHead(404)
    res.end()
  })
  .listen(port, () => console.log(`[WORKER] health server on :${port}`))

startEngine().catch((e) => {
  console.error('[WORKER] fatal:', e)
  process.exit(1)
})

process.on('unhandledRejection', (e: any) => console.error('[WORKER] unhandledRejection:', e?.message || e))
