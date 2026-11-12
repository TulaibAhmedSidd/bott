'use client'

/**
 * Save settings for a coin and start its bot. Throws an Error with a readable message
 * (validation, LIVE switched off, open position in another account, …).
 * Returns a warning string when the trading engine is offline.
 */
export async function launchBot(settings: Record<string, any> & { symbol: string }): Promise<string | undefined> {
  const cfg = await fetch('/api/config', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(settings),
  })
  const cfgData = await cfg.json().catch(() => ({}))
  if (!cfg.ok) throw new Error(cfgData.error || `Could not save settings (HTTP ${cfg.status})`)

  const start = await fetch('/api/start', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ symbol: settings.symbol }),
  })
  const startData = await start.json().catch(() => ({}))
  if (!start.ok) throw new Error(startData.error || `Could not start bot (HTTP ${start.status})`)
  if (startData.warning) alert(startData.warning)
  return startData.warning
}
