/** The map waits for this answer, so a slow or blocked server must not hold it up for longer than `timeoutMs`. */
export async function getApproxLocation(timeoutMs = 1500): Promise<{ lat: number; lng: number }> {
  try {
    const res = await fetch('https://trailradar.org/geo', { signal: AbortSignal.timeout(timeoutMs) })
    if (!res.ok) throw new Error('no geo data')
    const data = await res.json()
    // 0 is a valid coordinate (equator, Greenwich), so only reject non-numbers
    if (Number.isFinite(data.lat) && Number.isFinite(data.lon)) {
      return {
        lat: Math.round(data.lat * 10) / 10,
        lng: Math.round(data.lon * 10) / 10,
      }
    }
  } catch (err) {
    console.error('geo failed', err)
  }
  return { lat: 0, lng: 0 }
}
