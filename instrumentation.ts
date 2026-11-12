/**
 * Runs once when the Next.js server starts.
 * With ENGINE_IN_WEB=true the trading engine runs inside the web server (one free Render service
 * for dashboard + bot). On Vercel leave it off: serverless functions cannot run a 24/7 loop.
 */
export async function register() {
  // NEXT_RUNTIME is replaced at build time, so the edge bundle never includes the engine.
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { startEngineFromWeb } = await import('./instrumentation-node')
    await startEngineFromWeb()
  }
}
