import { describe, it, expect, vi, afterEach } from 'vitest'
import { fetchMultipleSpotGpx, fetchMultipleSpotParking, toElevationProfile, getTrailBySlug, getTrailById, primeSpot } from './trails'
import { bakedTrailDetails } from '../utils/bakedTrailDetails'

function ok(body: unknown) {
  return Promise.resolve({
    ok: true,
    status: 200,
    json: () => Promise.resolve(body),
    text: () => Promise.resolve(JSON.stringify(body)),
  })
}

function err(status: number, text = 'error') {
  return Promise.resolve({
    ok: false,
    status,
    json: () => Promise.resolve({ message: text }),
    text: () => Promise.resolve(text),
  })
}

afterEach(() => vi.unstubAllGlobals())

// ── fetchMultipleSpotParking ────────────────────────────────────────────────

describe('fetchMultipleSpotParking', () => {
  it('returns an empty Map without calling fetch when given no spot IDs', async () => {
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    const result = await fetchMultipleSpotParking([])
    expect(result).toEqual(new Map())
    expect(fetch).not.toHaveBeenCalled()
  })

  it('groups multiple lots by spot_id, including spots with zero lots', async () => {
    const rows = [
      { id: 'p1', spot_id: 's1', name: 'Lot A', lat: 47.8, lng: 13.0, info: [] },
      { id: 'p2', spot_id: 's1', name: 'Lot B', lat: 47.9, lng: 13.1, info: ['Kosten: kostenlos'] },
      { id: 'p3', spot_id: 's2', name: 'Lot C', lat: 48.0, lng: 13.2, info: null },
    ]
    vi.stubGlobal('fetch', vi.fn().mockReturnValue(ok(rows)))
    const result = await fetchMultipleSpotParking(['s1', 's2', 's3'])

    expect(result.get('s1')?.map(l => l.id)).toEqual(['p1', 'p2'])
    expect(result.get('s2')?.map(l => l.id)).toEqual(['p3'])
    expect(result.get('s3')).toEqual([])
  })

  it('applies a spot_id=in.(...) filter with all requested IDs', async () => {
    const fetch = vi.fn().mockReturnValue(ok([]))
    vi.stubGlobal('fetch', fetch)
    await fetchMultipleSpotParking(['s1', 's2'])
    const url: string = fetch.mock.calls[0][0]
    expect(url).toContain('spot_id=in.(s1,s2)')
  })

  it('throws when the request fails', async () => {
    vi.stubGlobal('fetch', vi.fn().mockReturnValue(err(500, 'server error')))
    await expect(fetchMultipleSpotParking(['s1'])).rejects.toThrow('parking fetch failed')
  })
})

// ── fetchMultipleSpotGpx ────────────────────────────────────────────────────

describe('fetchMultipleSpotGpx', () => {
  function routeFetch(tables: { spot_gpx_trails?: unknown[]; spot_gpx_tours?: unknown[] }) {
    return vi.fn((url: string) => {
      const table = String(url).split('/rest/v1/')[1]?.split('?')[0]
      return ok((tables as Record<string, unknown[]>)[table] ?? [])
    })
  }

  it('returns an empty Map without calling fetch when given no spot IDs', async () => {
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    const result = await fetchMultipleSpotGpx([])
    expect(result).toEqual(new Map())
    expect(fetch).not.toHaveBeenCalled()
  })

  it('scopes both requests to the requested spot IDs (no whole-table scan)', async () => {
    const fetch = routeFetch({})
    vi.stubGlobal('fetch', fetch)
    await fetchMultipleSpotGpx(['s1', 's2'])

    const urls = fetch.mock.calls.map(c => String(c[0]))
    const trailsUrl = urls.find(u => u.includes('/spot_gpx_trails'))!
    const toursUrl = urls.find(u => u.includes('/spot_gpx_tours'))!
    expect(trailsUrl).toContain('spot_id=in.(s1,s2)')
    expect(toursUrl).toContain('spot_id=in.(s1,s2)')
  })

  it('URL-encodes spot IDs in the filter', async () => {
    const fetch = routeFetch({})
    vi.stubGlobal('fetch', fetch)
    await fetchMultipleSpotGpx(['a b', 's/2'])

    const trailsUrl = fetch.mock.calls.map(c => String(c[0])).find(u => u.includes('/spot_gpx_trails'))!
    expect(trailsUrl).toContain('spot_id=in.(a%20b,s%2F2)')
  })

  it('groups trails and tours by spot_id, including spots with no GPX', async () => {
    const fetch = routeFetch({
      spot_gpx_trails: [
        { spot_id: 's1', name: 'T1', difficulty: 'S1', gpx_points: [[47, 13, 0]] },
        { spot_id: 's2', name: 'T2', difficulty: 'S2', gpx_points: [[48, 14, 0]] },
      ],
      spot_gpx_tours: [
        { spot_id: 's1', name: 'Tour 1', gpx_points: [[47, 13, 0]] },
      ],
    })
    vi.stubGlobal('fetch', fetch)
    const result = await fetchMultipleSpotGpx(['s1', 's2', 's3'])

    expect(result.get('s1')?.trails.map(t => t.name)).toEqual(['T1'])
    expect(result.get('s1')?.tours.map(t => t.name)).toEqual(['Tour 1'])
    expect(result.get('s2')?.trails.map(t => t.name)).toEqual(['T2'])
    expect(result.get('s3')).toEqual({ trails: [], tours: [] })
  })

  it('throws when a request fails', async () => {
    vi.stubGlobal('fetch', vi.fn().mockReturnValue(err(500, 'server error')))
    await expect(fetchMultipleSpotGpx(['s1'])).rejects.toThrow('spot_gpx_trails fetch failed')
  })
})

// ── getTrailBySlug ───────────────────────────────────────────────────────────

describe('getTrailBySlug', () => {
  function routeFetch(tables: {
    trails?: unknown[]; parks?: unknown[]; dirt_parks?: unknown[]
    trail_details?: unknown[]; trail_photos?: unknown[]
  }) {
    return vi.fn((url: string) => {
      const table = String(url).split('/rest/v1/')[1]?.split('?')[0]
      return ok((tables as Record<string, unknown[]>)[table] ?? [])
    })
  }

  it('resolves a trail by its slug and merges details + photos', async () => {
    vi.stubGlobal('fetch', routeFetch({
      trails: [{ id: 't-uuid', slug: 'flowtrail-kelkheim', name: 'Flowtrail Kelkheim', latitude: 50.1, longitude: 8.4 }],
      trail_details: [{ trail_id: 't-uuid', trail_description: 'Nice' }],
      trail_photos: [{ id: 'ph1', url: 'https://x/1.jpg' }],
    }))

    const res = await getTrailBySlug('flowtrail-kelkheim')
    expect(res).toMatchObject({
      id: 't-uuid',
      slug: 'flowtrail-kelkheim',
      type: 'trail',
      trail_description: 'Nice',
    })
    expect(res!.photos).toHaveLength(1)
  })

  it('falls through the three spot tables and tags the type', async () => {
    vi.stubGlobal('fetch', routeFetch({
      dirt_parks: [{ id: 'd-uuid', slug: 'pumptrack-muc', name: 'Pumptrack', latitude: 48, longitude: 11 }],
    }))
    const res = await getTrailBySlug('pumptrack-muc')
    expect(res).toMatchObject({ id: 'd-uuid', type: 'dirtpark' })
  })

  it('returns null when no spot owns the slug', async () => {
    vi.stubGlobal('fetch', routeFetch({}))
    expect(await getTrailBySlug('does-not-exist')).toBeNull()
  })

  it('URL-encodes the slug in the query', async () => {
    const fetch = routeFetch({})
    vi.stubGlobal('fetch', fetch)
    await getTrailBySlug('a b/c')
    expect(String(fetch.mock.calls[0][0])).toContain('slug=eq.a%20b%2Fc')
  })

  it('fetches only the baked trail_details columns, not select=*', async () => {
    const fetch = routeFetch({
      trails: [{ id: 't-uuid', slug: 'flowtrail', name: 'Flow', latitude: 50, longitude: 8 }],
    })
    vi.stubGlobal('fetch', fetch)
    await getTrailBySlug('flowtrail')

    const detailsUrl = fetch.mock.calls.map(c => String(c[0])).find(u => u.includes('/trail_details'))!
    expect(detailsUrl).not.toContain('select=*')
    // the fields bakedTrailDetails() reads must all be requested
    for (const col of ['rules', 'trail_description', 'status_hint', 'status_until', 'access_type', 'rain_closed_hours']) {
      expect(detailsUrl).toContain(col)
    }
  })
})

// ── getTrailBySlug via spot_slugs ────────────────────────────────────────────

describe('getTrailBySlug resolves the type from spot_slugs', () => {
  // Behaves like PostgREST: honours eq filters, so wrong-table queries come back empty.
  function db(tables: Record<string, Record<string, unknown>[]>) {
    return vi.fn((url: string) => {
      const u = new URL(url)
      let rows = tables[u.pathname.split('/rest/v1/')[1]!] ?? []
      for (const [col, val] of u.searchParams) {
        if (val.startsWith('eq.')) rows = rows.filter(r => String(r[col]) === val.slice(3))
      }
      return ok(rows)
    })
  }
  const spotTableCalls = (fetch: ReturnType<typeof db>) =>
    fetch.mock.calls.map(c => new URL(String(c[0])).pathname.split('/rest/v1/')[1]).filter(t => ['trails', 'parks', 'dirt_parks'].includes(t!))

  it('queries only the base table spot_slugs names, instead of all three', async () => {
    const fetch = db({
      spot_slugs: [{ slug: 'pumptrack-muc', spot_id: 'd-uuid', spot_type: 'dirtpark', is_current: true }],
      dirt_parks: [{ id: 'd-uuid', slug: 'pumptrack-muc', name: 'Pumptrack' }],
    })
    vi.stubGlobal('fetch', fetch)

    expect(await getTrailBySlug('pumptrack-muc')).toMatchObject({ id: 'd-uuid', type: 'dirtpark' })
    expect(spotTableCalls(fetch)).toEqual(['dirt_parks'])
  })

  it('still hides a hidden trail without probing the other tables', async () => {
    const fetch = db({
      spot_slugs: [{ slug: 'versteckt', spot_id: 'h1', spot_type: 'trail', is_current: true }],
      trails: [{ id: 'h1', slug: 'versteckt', visible: false }],
    })
    vi.stubGlobal('fetch', fetch)

    expect(await getTrailBySlug('versteckt')).toBeNull()
    expect(spotTableCalls(fetch)).toEqual(['trails'])
  })

  it('returns null for a region slug without querying any spot table', async () => {
    const fetch = db({ spot_slugs: [{ slug: 'allgaeu', spot_id: 'allgaeu', spot_type: 'region', is_current: true }] })
    vi.stubGlobal('fetch', fetch)

    expect(await getTrailBySlug('allgaeu')).toBeNull()
    expect(spotTableCalls(fetch)).toEqual([])
  })

  it('falls back to probing all three tables when spot_slugs has no current row', async () => {
    const fetch = db({ parks: [{ id: 'p-uuid', slug: 'bikepark-x', name: 'Bikepark X' }] })
    vi.stubGlobal('fetch', fetch)

    expect(await getTrailBySlug('bikepark-x')).toMatchObject({ id: 'p-uuid', type: 'bikepark' })
    expect(spotTableCalls(fetch).sort()).toEqual(['dirt_parks', 'parks', 'trails'])
  })
})

// ── park details (bike_park_details / dirt_park_details) ────────────────────────────────────

describe('spot details source per type', () => {
  function routeFetch(tables: Record<string, unknown[] | 'fail'>) {
    return vi.fn((url: string) => {
      const table = String(url).split('/rest/v1/')[1]?.split('?')[0]
      const rows = tables[table]
      if (rows === 'fail') return err(500)
      return ok(rows ?? [])
    })
  }
  const park = { id: 'p-uuid', slug: 'bikepark-x', name: 'Bikepark X', latitude: 47, longitude: 12 }
  const parkDetails = { id: 'p-uuid', status: 'open', opening_hours: 'Sa-So 9-17', trail_description: 'Lift + Trails', rules: [], last_update: '2026-09-30' }

  it('getTrailBySlug: bikepark exposes opening_hours + trail_description via bakedTrailDetails', async () => {
    const fetch = routeFetch({ parks: [park], bike_park_details: [parkDetails] })
    vi.stubGlobal('fetch', fetch)
    const res = await getTrailBySlug('bikepark-x')
    expect(res).toMatchObject({ type: 'bikepark', opening_hours: 'Sa-So 9-17', trail_description: 'Lift + Trails' })
    const baked = bakedTrailDetails(res)
    expect(baked.opening_hours).toBe('Sa-So 9-17')
    expect(baked.trail_description).toBe('Lift + Trails')
    const urls = fetch.mock.calls.map(c => String(c[0]))
    expect(urls.some(u => u.includes('/trail_details'))).toBe(false)
    expect(urls.find(u => u.includes('/bike_park_details'))).toContain('id=eq.p-uuid')
  })

  it('getTrailBySlug: trail still merges trail_details (regression)', async () => {
    const fetch = routeFetch({
      trails: [{ id: 't-uuid', slug: 'flow', name: 'Flow', latitude: 50, longitude: 8 }],
      trail_details: [{ trail_id: 't-uuid', trail_description: 'Nice' }],
    })
    vi.stubGlobal('fetch', fetch)
    const res = await getTrailBySlug('flow')
    expect(res).toMatchObject({ type: 'trail', trail_description: 'Nice' })
    expect(fetch.mock.calls.some(c => String(c[0]).includes('/bike_park_details'))).toBe(false)
  })

  it('getTrailById: bikepark exposes details, fetched only after the type is resolved', async () => {
    const fetch = routeFetch({ parks: [park], bike_park_details: [parkDetails] })
    vi.stubGlobal('fetch', fetch)
    const res = await getTrailById('p-uuid')
    expect(res).toMatchObject({ type: 'bikepark', opening_hours: 'Sa-So 9-17', trail_description: 'Lift + Trails' })
    expect(bakedTrailDetails(res).opening_hours).toBe('Sa-So 9-17')
    const urls = fetch.mock.calls.map(c => String(c[0]))
    expect(urls.some(u => u.includes('/trail_details'))).toBe(false)
    const firstDetails = urls.findIndex(u => u.includes('/bike_park_details'))
    expect(firstDetails).toBeGreaterThanOrEqual(3) // after trails/parks/dirt_parks
  })

  it('getTrailById: trail still merges trail_details (regression)', async () => {
    vi.stubGlobal('fetch', routeFetch({
      trails: [{ id: 't-uuid', name: 'Flow', latitude: 50, longitude: 8 }],
      trail_details: [{ trail_id: 't-uuid', trail_description: 'Nice' }],
    }))
    expect(await getTrailById('t-uuid')).toMatchObject({ type: 'trail', trail_description: 'Nice' })
  })

  it('getTrailBySlug: dirtpark exposes status + description from dirt_park_details', async () => {
    const dirt = { id: 'd-uuid', slug: 'pumptrack-muc', name: 'Pumptrack', latitude: 48, longitude: 11, pumptrack: true, dirtpark: false }
    const fetch = routeFetch({
      dirt_parks: [dirt],
      dirt_park_details: [{ id: 'd-uuid', status: 'closed', opening_hours: 'tagsüber', trail_description: 'Asphalt-Pumptrack' }],
    })
    vi.stubGlobal('fetch', fetch)
    const res = await getTrailBySlug('pumptrack-muc')
    expect(res).toMatchObject({ type: 'dirtpark', status: 'closed', opening_hours: 'tagsüber', trail_description: 'Asphalt-Pumptrack' })
    expect(bakedTrailDetails(res).trail_description).toBe('Asphalt-Pumptrack')
    const urls = fetch.mock.calls.map(c => String(c[0]))
    expect(urls.some(u => u.includes('/trail_details'))).toBe(false)
    expect(urls.find(u => u.includes('/dirt_park_details'))).toContain('id=eq.d-uuid')
  })

  it('a failed bike_park_details fetch degrades to empty details', async () => {
    vi.stubGlobal('fetch', routeFetch({ parks: [park], bike_park_details: 'fail' }))
    const res = await getTrailBySlug('bikepark-x')
    expect(res).toMatchObject({ id: 'p-uuid', type: 'bikepark' })
    expect(bakedTrailDetails(res).opening_hours).toBe('')
  })
})

// ── toElevationProfile ───────────────────────────────────────────────────────

describe('toElevationProfile', () => {
  it('returns empty array for empty input', () => {
    expect(toElevationProfile([])).toEqual([])
  })

  it('first point always has dist 0', () => {
    const points: [number, number, number][] = [
      [48.0, 11.5, 500],
      [48.001, 11.501, 510],
    ]
    const profile = toElevationProfile(points)
    expect(profile[0].dist).toBe(0)
  })

  it('distance increases for subsequent points', () => {
    const points: [number, number, number][] = [
      [48.0, 11.5, 500],
      [48.01, 11.51, 520],
      [48.02, 11.52, 540],
    ]
    const profile = toElevationProfile(points)
    expect(profile[1].dist).toBeGreaterThan(0)
    expect(profile[2].dist).toBeGreaterThan(profile[1].dist)
  })

  it('preserves altitude values', () => {
    const points: [number, number, number][] = [
      [48.0, 11.5, 500],
      [48.001, 11.501, 600],
    ]
    const profile = toElevationProfile(points)
    expect(profile[0].alt).toBe(500)
    expect(profile[1].alt).toBe(600)
  })

  it('does not collapse closely-spaced points onto the same distance bucket', () => {
    // Points ~11m apart. Rounding cumulative distance to 0.1km/100m — as
    // this function used to do — gave every one of these nine points the
    // same `dist`, corrupting the SpotPanel elevation chart's x-axis for
    // short/technical trails (see app/map/spot_panel/elevationSvg.ts, which
    // positions each plotted point by `dist`).
    const points: [number, number, number][] = Array.from({ length: 9 }, (_, i) => [
      48.0 + i * 0.0001, 11.5, 500 + i,
    ])
    const profile = toElevationProfile(points)
    const dists = profile.map(p => p.dist)
    expect(new Set(dists).size).toBe(dists.length)
  })
})

// ── hidden trails (visible = false) ─────────────────────────────────────────

describe('hidden trails on the detail page', () => {
  const HIDDEN = { id: 'h1', slug: 'versteckt', name: 'Versteckter Trail', latitude: 48, longitude: 11, approved: true, visible: false }

  // Behaves like PostgREST: `visible=eq.true` drops the hidden row.
  function mockDb() {
    vi.stubGlobal('fetch', vi.fn((url: string) => {
      const u = new URL(url)
      const table = u.pathname.split('/rest/v1/')[1]
      let rows: Record<string, unknown>[] = table === 'trails' ? [HIDDEN] : []
      if (u.searchParams.get('visible') === 'eq.true') rows = rows.filter(r => r.visible === true)
      return ok(rows)
    }))
  }

  it('getTrailBySlug does not resolve a hidden trail', async () => {
    mockDb()
    expect(await getTrailBySlug('versteckt')).toBeNull()
  })

  it('getTrailById does not resolve a hidden trail', async () => {
    mockDb()
    expect(await getTrailById('h1')).toBeNull()
  })
})

describe('getTrailBySlug with a hint (spot already known on the client)', () => {
  const calls = (f: ReturnType<typeof vi.fn>) => f.mock.calls.map(c => String(c[0]))

  it('skips spot_slugs and fires base, details and photos in one concurrent wave', async () => {
    const started: string[] = []
    const gates: Array<() => void> = []
    const fetch = vi.fn((url: string) => {
      started.push(String(url).split('/rest/v1/')[1].split('?')[0])
      const table = started[started.length - 1]
      const body = table === 'trails' ? [{ id: 't1', slug: 's', name: 'S', latitude: 1, longitude: 1 }] : []
      return new Promise(resolve => gates.push(() => resolve({ ok: true, status: 200, json: () => Promise.resolve(body) })))
    })
    vi.stubGlobal('fetch', fetch)

    const p = getTrailBySlug('s', { id: 't1', type: 'trail' })
    await Promise.resolve()
    // All three requests are in flight before any answered.
    expect(started.sort()).toEqual(['trail_details', 'trail_photos', 'trails'])
    gates.forEach(g => g())
    expect((await p)?.id).toBe('t1')
    expect(calls(fetch).some(u => u.includes('spot_slugs'))).toBe(false)
  })

  it('falls back to the slug lookup when the hinted row is gone', async () => {
    const fetch = vi.fn((url: string) => {
      const table = String(url).split('/rest/v1/')[1].split('?')[0]
      const rows: Record<string, unknown[]> = {
        spot_slugs: [{ slug: 's', spot_id: 'new', spot_type: 'trail' }],
        trails: String(url).includes('id=eq.new') ? [{ id: 'new', slug: 's', name: 'S', latitude: 1, longitude: 1 }] : [],
      }
      return ok(rows[table] ?? [])
    })
    vi.stubGlobal('fetch', fetch)

    const res = await getTrailBySlug('s', { id: 'stale', type: 'trail' })

    expect(res?.id).toBe('new')
    expect(calls(fetch).some(u => u.includes('spot_slugs'))).toBe(true)
  })
})

describe('primeSpot (the map asks before the spot page has loaded)', () => {
  const rows = (url: string) => ok(url.includes('/trails?') ? [{ id: 't1', slug: 's', name: 'Flow', latitude: 1, longitude: 2 }] : [])

  it('the page takes over the running request, once', async () => {
    const fetch = vi.fn((url: string) => rows(url))
    vi.stubGlobal('fetch', fetch)
    primeSpot('s', { id: 't1', type: 'trail' })
    const asked = fetch.mock.calls.length
    expect(asked).toBeGreaterThan(0)
    expect(await getTrailBySlug('s', { id: 't1', type: 'trail' })).toMatchObject({ id: 't1', name: 'Flow' })
    expect(fetch).toHaveBeenCalledTimes(asked)
    await getTrailBySlug('s', { id: 't1', type: 'trail' })
    expect(fetch.mock.calls.length).toBeGreaterThan(asked)
  })

  it('a failed early request is asked again by the page', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')))
    primeSpot('s', { id: 't1', type: 'trail' })
    vi.stubGlobal('fetch', vi.fn((url: string) => rows(url)))
    expect(await getTrailBySlug('s', { id: 't1', type: 'trail' })).toMatchObject({ id: 't1' })
  })
})
