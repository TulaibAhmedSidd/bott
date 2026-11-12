import EngineHeartbeat from '@/app/models/EngineHeartbeat'

export async function getEngineStatus() {
  const hb: any = await EngineHeartbeat.findById('engine').lean()
  const ageMs = hb?.beatAt ? Date.now() - new Date(hb.beatAt).getTime() : null
  return {
    online: ageMs !== null && ageMs < 30_000,
    lastBeatAt: hb?.beatAt || null,
    ageSeconds: ageMs === null ? null : Math.round(ageMs / 1000),
    host: hb?.host || null,
    symbols: hb?.symbols || [],
  }
}
