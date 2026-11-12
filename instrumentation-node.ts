export async function startEngineFromWeb() {
  if (String(process.env.ENGINE_IN_WEB || '').toLowerCase() !== 'true') return
  if (process.env.VERCEL) {
    console.warn('[ENGINE] ENGINE_IN_WEB ignored on Vercel (serverless). Run the worker instead.')
    return
  }
  const { startEngine } = await import('./app/bot/engine')
  startEngine().catch((e) => console.error('[ENGINE] failed to start:', e))
}
