import { describe, expect, it, vi } from 'vitest';
// @ts-expect-error plain .mjs
import * as lib from './daily-report-lib.mjs';

const { aggregateBaseline, berlinMidnight, buildOverview, changeOf, collectDailyReport, dayWindow, deviceShares, experimentProgress, formatChange, isPerfSlower, parsePerfQuery, perfBucket, percentile, renderDailyMarkdown, retentionSummary, summariseLoadingSpeed, tagVisits, topPages, topReferrers, topSpots, yesterdayInBerlin } = lib;

const retentionRows = [
  { date: '2026-11-07 00:00:00', day: 0, visitors: 71, returnVisitors: 71, percentage: 100 },
  { date: '2026-11-07 00:00:00', day: 1, visitors: 71, returnVisitors: 3, percentage: 4.2 },
];

describe('Berlin day windows', () => {
  it('spans local midnight to midnight in CET (DST-free November date)', () => {
    const w = dayWindow('2026-11-10');
    expect(w.startAt).toBe(Date.parse('2026-11-10T00:00:00+01:00'));
    expect(w.endAt).toBe(Date.parse('2026-11-11T00:00:00+01:00') - 1);
  });

  it('uses CEST for summer dates', () => {
    expect(berlinMidnight('2026-07-01')).toBe(Date.parse('2026-07-01T00:00:00+02:00'));
  });

  it('picks yesterday in Berlin, not UTC', () => {
    // 2026-11-09T23:30Z is already 2026-11-10 00:30 in Berlin, so "yesterday" is 2026-11-09.
    expect(yesterdayInBerlin(new Date('2026-11-09T23:30:00Z'))).toBe('2026-11-09');
    // 2026-11-09T22:30Z is still 2026-11-09 23:30 in Berlin, so "yesterday" is 2026-11-08.
    expect(yesterdayInBerlin(new Date('2026-11-09T22:30:00Z'))).toBe('2026-11-08');
  });
});

describe('changeOf / formatChange', () => {
  it('computes percentage change and handles a zero baseline', () => {
    expect(changeOf(120, 100, 'pct')).toBeCloseTo(0.2);
    expect(changeOf(5, 0, 'pct')).toBeNull();
    expect(changeOf(0, 0, 'pct')).toBe(0);
    expect(formatChange(null, 'pct')).toBe('n/a');
  });

  it('computes percentage-point change for rates', () => {
    expect(changeOf(0.25, 0.2, 'pp')).toBeCloseTo(0.05);
    expect(formatChange(changeOf(0.25, 0.2, 'pp'), 'pp')).toBe('+5.0 pp');
  });
});

describe('retentionSummary', () => {
  it('weights day-1 return across cohorts and reports missing day-7 as n/a', () => {
    const rows = [...retentionRows, { date: '2026-11-08 00:00:00', day: 0, visitors: 50, returnVisitors: 50, percentage: 100 }, { date: '2026-11-08 00:00:00', day: 1, visitors: 50, returnVisitors: 5, percentage: 10 }];
    const r = retentionSummary(rows);
    expect(r.day1.rate).toBeCloseTo(8 / 121);
    expect(r.day1.cohorts).toBe(2);
    expect(r.day7.rate).toBeNull();
    expect(r.day7.cohorts).toBe(0);
  });

  it('tolerates a missing response', () => {
    expect(retentionSummary(undefined).day1.rate).toBeNull();
  });
});

describe('top lists', () => {
  const urls = [
    { x: '/trails/a/', y: 3 },
    { x: '/trails/a', y: 2 },
    { x: '/trails/b', y: 9 },
    { x: '/map', y: 50 },
    { x: '/trails/', y: 1 },
    { x: null, y: 4 },
  ];

  it('keeps only spot urls and strips trailing slashes', () => {
    expect(topSpots(urls)).toEqual([{ key: '/trails/b', count: 9 }, { key: '/trails/a', count: 5 }]);
  });

  it('merges trailing-slash duplicates and drops /embed iframe views', () => {
    const rows = [{ x: '/map', y: 37 }, { x: '/map/', y: 20 }, { x: '/embed/abc/', y: 13 }, { x: '/', y: 41 }];
    expect(topPages(rows)).toEqual([{ key: '/map', count: 57 }, { key: '/', count: 41 }]);
  });

  it('ranks pages by count and drops null urls', () => {
    expect(topPages(urls, 2)).toEqual([{ key: '/map', count: 50 }, { key: '/trails/b', count: 9 }]);
  });

  it('labels null and empty referrers as direct', () => {
    expect(topReferrers([{ x: null, y: 4 }, { x: '', y: 1 }, { x: 'google.com', y: 2 }])).toEqual([
      { key: 'direct', count: 5 },
      { key: 'google.com', count: 2 },
    ]);
  });

  it('turns device counts into shares', () => {
    const d = deviceShares([{ x: 'desktop', y: 3 }, { x: 'mobile', y: 1 }]);
    expect(d.map(x => [x.key, x.share])).toEqual([['desktop', 0.75], ['mobile', 0.25]]);
  });
});

describe('experiment progress', () => {
  it('estimates days left from the lead arm pace', () => {
    // min 90 visits after 4 days -> 22.5/day; need 210 more -> ceil(9.33) = 10
    const p = experimentProgress({ variants: ['a', 'b'], visitsByVariant: { a: 120, b: 90 }, minVisitsPerVariant: 300, daysSoFar: 4 });
    expect(p.minVisits).toBe(90);
    expect(p.ready).toBe(false);
    expect(p.daysLeft).toBe(10);
  });

  it('is ready once every arm reached the minimum', () => {
    const p = experimentProgress({ variants: ['a', 'b'], visitsByVariant: { a: 310, b: 300 }, minVisitsPerVariant: 300, daysSoFar: 9 });
    expect(p.ready).toBe(true);
    expect(p.daysLeft).toBe(0);
  });

  it('has no estimate without visits', () => {
    const p = experimentProgress({ variants: ['a', 'b'], visitsByVariant: {}, minVisitsPerVariant: 300, daysSoFar: 1 });
    expect(p.daysLeft).toBeNull();
  });

  it('reads visits per variant from tag metrics', () => {
    expect(tagVisits({ 'aa-baseline:a': 4, 'other:a': 99 }, 'aa-baseline', ['a', 'b'])).toEqual({ a: 4, b: 0 });
  });
});

describe('overview', () => {
  it('builds rows with pp change for rates and pct change for counts', () => {
    const base = { visits: 100, visitors: 80, activeTimeMedian: 60, actionsPerVisit: 1, bounceRate: 0.4, engagedRate: 0.3 };
    const day = { visits: 110, visitors: 80, activeTimeMedian: 60, actionsPerVisit: 1, bounceRate: 0.5, engagedRate: 0.3 };
    const rows = buildOverview(day, base);
    expect(rows.find(r => r.label === 'Visits').change).toBeCloseTo(0.1);
    expect(rows.find(r => r.label === 'Bounce rate').kind).toBe('pp');
    expect(rows.find(r => r.label === 'Bounce rate').change).toBeCloseTo(0.1);
  });

  it('averages daily counts and sums rate totals for the baseline', () => {
    const day = (visits: number, bounces: number) => ({ stats: { visits, visitors: visits, pageviews: visits, bounces, totaltime: visits * 10 }, events: {} });
    const b = aggregateBaseline([day(10, 5), day(30, 5)]);
    expect(b.visits).toBe(20);
    expect(b.bounceRate).toBeCloseTo(10 / 40);
  });
});

describe('renderDailyMarkdown', () => {
  it('renders the overview, the fixed caveat and the no-experiment note', async () => {
    const md = renderDailyMarkdown({
      day: '2026-11-09',
      botsExcluded: { count: 3, countries: ['CN'] },
      window: { day: dayWindow('2026-11-09'), baseline: dayWindow('2026-11-02') },
      overview: buildOverview({ visits: 10, visitors: 8, activeTimeMedian: 30, actionsPerVisit: 1, bounceRate: 0.5, engagedRate: 0.2 }, { visits: 5, visitors: 4, activeTimeMedian: 30, actionsPerVisit: 1, bounceRate: 0.5, engagedRate: 0.2 }),
      visitsPerVisitor: 1.25,
      retention: retentionSummary(retentionRows),
      topPages: [],
      topSpots: [],
      referrers: [],
      devices: [],
      experiment: null,
    });
    expect(md).toContain('| Visits | 10 | 5 | +100.0% |');
    expect(md).toContain('Lower bound: Umami re-identifies by IP');
    expect(md).toContain('No active experiment.');
    expect(md).toContain('Engagement v3: computed from raw events');
    expect(md).toContain('| Engaged rate | 20.0% | 20.0% | +0.0 pp |');
    expect(md).toContain('Day-7 return: n/a');
    expect(md).toContain('## Loading speed (real visitors)');
  });
});

describe('collectDailyReport', () => {
  const t = (day: string, h: number, s = 0) => Date.parse(`${day}T${String(h).padStart(2, '0')}:00:${String(s).padStart(2, '0')}+01:00`);
  const row = (visitId: string, at: number, extra: Record<string, unknown>) => ({ visitId, createdAt: new Date(at).toISOString(), urlPath: '/map', tag: null, eventType: 2, eventName: null, ...extra });
  // x1: engaged visit on the report day, variant a. x2: bounce in the baseline, variant b.
  const activity: Record<string, unknown[]> = {
    x1: [row('v1', t('2026-11-09', 10), { eventType: 1, tag: 'aa-baseline:a' }), row('v1', t('2026-11-09', 10, 2), { eventName: 'search', tag: 'aa-baseline:a' }), row('v1', t('2026-11-09', 10, 30), { eventName: 'like', tag: 'aa-baseline:a' })],
    x2: [row('v2', t('2026-11-05', 12), { eventType: 1, tag: 'aa-baseline:b' })],
  };
  function mockUmami({ retention = retentionRows, perfEvents = [], perfSessions = [{ id: 'x1', country: 'DE' }, { id: 'x2', country: 'DE' }] } = {}) {
    const calls: Array<{ path: string; params: Record<string, string>; method: string; headers: Record<string, string>; body?: any }> = [];
    const fetchFn = vi.fn(async (url: string, init: any = {}) => {
      const u = new URL(url);
      calls.push({
        path: u.pathname,
        params: Object.fromEntries(u.searchParams),
        method: init.method ?? 'GET',
        headers: init.headers ?? {},
        body: init.body ? JSON.parse(init.body) : undefined,
      });
      const ok = (body: unknown) => ({ ok: true, status: 200, json: async () => body });
      if (u.pathname === '/api/auth/login') return ok({ token: 'tok' });
      if (u.pathname === '/api/reports/retention') return ok(retention);
      if (u.pathname.endsWith('/events')) return ok({ data: perfEvents, count: perfEvents.length, page: 1, pageSize: 500 });
      if (u.pathname.endsWith('/sessions')) {
        const list = Number(u.searchParams.get('pageSize')) === 500 ? perfSessions : [{ id: 'x1' }, { id: 'x2' }];
        return ok({ data: list, count: list.length, page: 1, pageSize: Number(u.searchParams.get('pageSize')) || 100 });
      }
      const am = u.pathname.match(/\/sessions\/(.+)\/activity$/);
      if (am) return ok(activity[am[1]]);
      if (u.pathname.endsWith('/stats')) {
        return ok({ pageviews: { value: 10 }, visitors: { value: 5 }, visits: { value: 6 }, bounces: { value: 2 }, totaltime: { value: 600 } });
      }
      if (u.pathname.endsWith('/metrics')) {
        const rows: Record<string, unknown[]> = {
          url: [{ x: '/trails/a/', y: 3 }, { x: '/map', y: 7 }],
          referrer: [{ x: null, y: 2 }],
          device: [{ x: 'desktop', y: 4 }, { x: 'mobile', y: 2 }],
        };
        return ok(rows[u.searchParams.get('type') ?? ''] ?? []);
      }
      return { ok: false, status: 404, json: async () => ({}) };
    });
    return { fetchFn, calls };
  }

  const registry = {
    active: 'aa-baseline',
    experiments: [{ id: 'aa-baseline', hypothesis: 'A/A', variants: ['a', 'b'], primaryMetric: 'engagedRate', minVisitsPerVariant: 300, status: 'running', startedAt: '2026-11-01' }],
  };

  it('sends the Bearer token, the retention body and the requested metric types', async () => {
    const { fetchFn, calls } = mockUmami();
    const report = await collectDailyReport({ fetch: fetchFn, baseUrl: 'https://umami.test', websiteId: '7', username: 'u', password: 'p', day: '2026-11-09', registry });

    const login = calls.find(c => c.path === '/api/auth/login');
    expect(login?.method).toBe('POST');
    expect(login?.body).toEqual({ username: 'u', password: 'p' });

    const authed = calls.filter(c => c.path !== '/api/auth/login');
    expect(authed.length).toBeGreaterThan(0);
    expect(authed.every(c => c.headers.Authorization === 'Bearer tok')).toBe(true);

    const retentionCall = calls.find(c => c.path === '/api/reports/retention');
    expect(retentionCall?.method).toBe('POST');
    expect(retentionCall?.body).toEqual({
      websiteId: '7',
      dateRange: {
        startDate: new Date(Date.parse('2026-10-13T00:00:00+02:00')).toISOString(),
        endDate: new Date(Date.parse('2026-11-10T00:00:00+01:00') - 1).toISOString(),
      },
      timezone: 'Europe/Berlin',
    });

    const types = new Set(calls.filter(c => c.path.endsWith('/metrics')).map(c => c.params.type));
    expect(types).toEqual(new Set(['url', 'referrer', 'device']));
    // One raw-visit fetch for day + baseline: 1 sessions page + 2 activity calls.
    expect(calls.filter(c => c.path.endsWith('/sessions'))).toHaveLength(1);
    expect(report.botsExcluded).toEqual({ count: 0, countries: ['CN', 'US'] });
    expect(calls.filter(c => c.path.endsWith('/activity'))).toHaveLength(2);
    const ov = Object.fromEntries(report.overview.map((r: any) => [r.label, r]));
    expect(ov['Engaged rate'].day).toBe(1);
    expect(ov['Engaged rate'].base).toBe(0);
    expect(ov['Bounce rate'].base).toBe(1);
    expect(ov['Active time median (s)'].day).toBe(30);

    // Visits/visitors come from filtered raw visits, so /stats is never called.
    expect(calls.filter(c => c.path.endsWith('/stats'))).toHaveLength(0);
    expect(ov.Visits.day).toBe(1);
    expect(ov.Visitors.day).toBe(1);

    expect(report.topSpots).toEqual([{ key: '/trails/a', count: 3 }]);
    expect(report.topPages[0]).toEqual({ key: '/map', count: 7 });
    expect(report.referrers).toEqual([{ key: 'direct', count: 2 }]);
    expect(report.experiment.variants).toEqual([{ variant: 'a', visits: 1 }, { variant: 'b', visits: 1 }]);
    expect(report.experiment.minVisits).toBe(1);
    expect(report.experiment.daysLeft).toBe(Math.ceil((300 - 1) / (1 / 9)));
  });

  it('counts experiment visits by landing page when the experiment sets one', async () => {
    const { fetchFn } = mockUmami();
    const run = (landingPath: string) => collectDailyReport({ fetch: fetchFn, baseUrl: 'https://umami.test', websiteId: '7', username: 'u', password: 'p', day: '2026-11-09', registry: { ...registry, experiments: [{ ...registry.experiments[0], landingPath }] } });
    expect((await run('/map')).experiment.variants.map((v: any) => v.visits)).toEqual([1, 1]);
    expect((await run('/')).experiment.variants.map((v: any) => v.visits)).toEqual([0, 0]);
  });

  it('excludes CN visits from the overview and reports the count', async () => {
    const { fetchFn } = mockUmami();
    const f = vi.fn(async (url: string, init: any = {}) => {
      const u = new URL(url);
      if (u.pathname.endsWith('/sessions')) return { ok: true, status: 200, json: async () => ({ data: [{ id: 'x1', country: 'DE' }, { id: 'x2', country: 'DE' }, { id: 'x3', country: 'CN' }, { id: 'x4', country: 'CN' }], count: 4 }) };
      const m = u.pathname.match(/\/sessions\/(x[34])\/activity$/);
      if (m) return { ok: true, status: 200, json: async () => [row('c' + m[1], t('2026-11-09', 11), { eventType: 1, sessionId: m[1] })] };
      return fetchFn(url, init);
    });
    const report = await collectDailyReport({ fetch: f, baseUrl: 'https://umami.test', websiteId: '7', username: 'u', password: 'p', day: '2026-11-09', registry });
    const ov = Object.fromEntries(report.overview.map((r: any) => [r.label, r]));
    expect(report.botsExcluded.count).toBe(2);
    expect(ov.Visits.day).toBe(1);
    expect(ov['Engaged rate'].day).toBe(1);
    expect(report.experiment.variants).toEqual([{ variant: 'a', visits: 1 }, { variant: 'b', visits: 1 }]);
    expect(renderDailyMarkdown(report)).toContain('Excluded 2 bot visits (CN, US)');
  });

  it('counts the start day when startedAt is a timestamp', async () => {
    const { fetchFn } = mockUmami();
    const tsRegistry = { ...registry, experiments: [{ ...registry.experiments[0], startedAt: '2026-11-09T19:05:00Z' }] };
    const report = await collectDailyReport({ fetch: fetchFn, baseUrl: 'https://umami.test', websiteId: '7', username: 'u', password: 'p', day: '2026-11-09', registry: tsRegistry });
    expect(report.experiment.notStarted).toBeFalsy();
  });

  it('skips the experiment when the day is before its start', async () => {
    const { fetchFn, calls } = mockUmami();
    const report = await collectDailyReport({ fetch: fetchFn, baseUrl: 'https://umami.test', websiteId: '7', username: 'u', password: 'p', day: '2026-10-20', registry });
    expect(report.experiment.notStarted).toBe(true);
    expect(calls.some(c => c.params.type === 'tag')).toBe(false);
  });
});

describe('buildOverview seconds', () => {
  it('compares seconds as displayed: 0.4 s vs 0.3 s is 0 → 0, no change', () => {
    const row = buildOverview({ activeTimeMedian: 0.4 }, { activeTimeMedian: 0.3 }).find(r => r.label.startsWith('Active time'));
    expect(row.change).toBe(0);
  });
});

describe('loading speed helpers', () => {
  it.each([
    ['page=map&pins=1200&tap=350&lcp=1800&sw=0&conn=4g', { page: 'map', pins: 1200, tap: 350, lcp: 1800, repeat: false, conn: '4g' }],
    ['page=map&pins=500&sw=1', { page: 'map', pins: 500, tap: null, lcp: null, repeat: true, conn: null }],
    ['page=spot&pins=900&lcp=1100&sw=0', { page: 'spot', pins: null, tap: null, lcp: 1100, repeat: false, conn: null }],
    ['page=home&lcp=bad&tap=-10&sw=2', { page: 'home', pins: null, tap: null, lcp: null, repeat: null, conn: null }],
    ['', { page: null, pins: null, tap: null, lcp: null, repeat: null, conn: null }],
  ])('parsePerfQuery(%j)', (q, expected) => {
    expect(parsePerfQuery(q)).toEqual(expected);
  });

  it.each([
    [[], 0.75, null],
    [[500], 0.75, 500],
    [[100, 200, 300, 400], 0.5, 250],
    [[100, 200, 300, 400], 0.75, 325],
    [[400, 100, 300, 200], 0.75, 325],
  ])('percentile(%j, %s) -> %s', (vals, p, expected) => {
    expect(percentile(vals, p)).toBe(expected);
  });

  it.each([
    ['below min samples -> not enough data', Array.from({ length: 29 }, () => 1000), { n: 29, p75: null, enoughData: false }],
    ['at min samples -> p75 computed', Array.from({ length: 30 }, (_, i) => (i + 1) * 100), { n: 30, p75: 2275, enoughData: true }],
  ])('perfBucket: %s', (_name, vals, expected) => {
    expect(perfBucket(vals)).toEqual(expected);
  });

  it.each([
    ['slower: >=25% and >=300ms on exact boundary', { n: 30, p75: 1500 }, { n: 30, p75: 1200 }, true],
    ['slower: clearly worse', { n: 40, p75: 2000 }, { n: 100, p75: 1000 }, true],
    ['not slower: >=25% (+50%) but only +200ms (<300ms)', { n: 40, p75: 600 }, { n: 100, p75: 400 }, false],
    ['not slower: >=300ms (+500ms) but only +12.5% (<25%)', { n: 40, p75: 4500 }, { n: 100, p75: 4000 }, false],
    ['not slower: faster', { n: 40, p75: 900 }, { n: 100, p75: 1200 }, false],
    ['not slower: recent below 30 samples', { n: 29, p75: 2500 }, { n: 100, p75: 1000 }, false],
    ['not slower: prior below 30 samples', { n: 40, p75: 2500 }, { n: 29, p75: 1000 }, false],
  ])('isPerfSlower: %s', (_label, recent7, prior28, expected) => {
    expect(isPerfSlower(recent7, prior28)).toBe(expected);
  });

  it('summariseLoadingSpeed separates windows and first/repeat pins, and flags slower regressions', () => {
    const day = '2026-11-30';
    const atDay = (d: string) => Date.parse(`${d}T12:00:00+01:00`);
    const events: Array<{ at: number; urlQuery: string }> = [];
    // Prior 28d (2026-10-27..2026-11-23): 35 fast first-visit map loads (1000ms) + 35 repeat (500ms) + 35 taps (200ms) + 35 LCP (1200ms).
    for (let i = 0; i < 35; i++) {
      events.push({ at: atDay('2026-11-10'), urlQuery: 'page=map&pins=1000&tap=200&lcp=1200&sw=0' });
      events.push({ at: atDay('2026-11-10'), urlQuery: 'page=map&pins=500&sw=1' });
    }
    // Last 7d (2026-11-24..2026-11-30): 32 slower first-visit map loads (1600ms -> +60%, +600ms -> slower!),
    // 32 repeat loads (550ms -> ok), 10 taps (not enough data), 32 LCP (1300ms -> +8.3% -> ok).
    for (let i = 0; i < 32; i++) {
      const tapPart = i < 10 ? '&tap=900' : '';
      events.push({ at: atDay('2026-11-28'), urlQuery: `page=map&pins=1600${tapPart}&lcp=1300&sw=0` });
      events.push({ at: atDay('2026-11-28'), urlQuery: 'page=map&pins=550&sw=1' });
    }
    const summary = summariseLoadingSpeed(events, { day, botsExcluded: 4 });
    const byKey = Object.fromEntries(summary.metrics.map((m: any) => [m.key, m]));
    expect(summary.botsExcluded).toBe(4);
    expect(byKey.pinsFirst.last7).toEqual({ n: 32, p75: 1600, enoughData: true });
    expect(byKey.pinsFirst.prior28).toEqual({ n: 35, p75: 1000, enoughData: true });
    expect(byKey.pinsFirst.slower).toBe(true);
    expect(byKey.pinsRepeat.last7).toEqual({ n: 32, p75: 550, enoughData: true });
    expect(byKey.pinsRepeat.slower).toBe(false);
    expect(byKey.tap.last7).toEqual({ n: 10, p75: null, enoughData: false });
    expect(byKey.tap.last28.enoughData).toBe(true);
    expect(byKey.tap.slower).toBe(false);
    expect(byKey.lcp.slower).toBe(false);

    const md = renderDailyMarkdown({
      day,
      botsExcluded: { count: 0, countries: ['CN'] },
      window: { day: dayWindow(day), baseline: dayWindow('2026-11-23') },
      overview: [],
      visitsPerVisitor: null,
      retention: retentionSummary([]),
      topPages: [],
      topSpots: [],
      referrers: [],
      devices: [],
      experiment: null,
      loadingSpeed: summary,
    });
    expect(md).toContain('## Loading speed (real visitors)');
    expect(md).toContain('| Pins visible (first visit) | 1600 ms (n=32) |');
    expect(md).toContain('slower (prior 28d: 1000 ms, n=35)');
    expect(md).toContain('| Pin tap | not enough data (n=10) |');
    expect(md).toContain('Excluded 4 bot measurements (CN)');
  });
});

describe('collectDailyReport ignores perf in overview and excludes bots from loading speed', () => {
  const t = (day: string, h: number, s = 0) => Date.parse(`${day}T${String(h).padStart(2, '0')}:00:${String(s).padStart(2, '0')}+01:00`);
  const row = (visitId: string, at: number, extra: Record<string, unknown>) => ({ visitId, createdAt: new Date(at).toISOString(), urlPath: '/map', tag: null, eventType: 2, eventName: null, ...extra });

  it('keeps overview unchanged with perf at 30 s and filters CN bots from loadingSpeed', async () => {
    const perfRows = Array.from({ length: 30 }, (_, i) => ({
      id: `p${i}`, sessionId: 'sDE', createdAt: new Date(t('2026-11-09', 10)).toISOString(),
      urlPath: '/map', urlQuery: 'page=map&pins=1100&lcp=1500&sw=0', eventType: 2, eventName: 'perf',
    }));
    const cnPerf = Array.from({ length: 5 }, (_, i) => ({
      id: `c${i}`, sessionId: 'sCN', createdAt: new Date(t('2026-11-09', 10)).toISOString(),
      urlPath: '/map', urlQuery: 'page=map&pins=9999&lcp=9999&sw=0', eventType: 2, eventName: 'perf',
    }));
    const makeFetch = (withPerfInActivity: boolean) => vi.fn(async (url: string) => {
      const u = new URL(url);
      const ok = (body: unknown) => ({ ok: true, status: 200, json: async () => body });
      if (u.pathname === '/api/auth/login') return ok({ token: 'tok' });
      if (u.pathname === '/api/reports/retention') return ok([]);
      if (u.pathname.endsWith('/metrics')) return ok([]);
      if (u.pathname.endsWith('/events')) return ok({ data: [...perfRows, ...cnPerf], count: 35, page: 1, pageSize: 500 });
      if (u.pathname.endsWith('/sessions')) {
        return ok({ data: [{ id: 'sDE', country: 'DE' }, { id: 'sCN', country: 'CN' }], count: 2, page: 1, pageSize: Number(u.searchParams.get('pageSize')) || 100 });
      }
      if (u.pathname.includes('/sessions/sDE/activity')) {
        const base = [row('v1', t('2026-11-09', 10), { eventType: 1, sessionId: 'sDE' })];
        if (withPerfInActivity) base.push(row('v1', t('2026-11-09', 10, 30), { eventName: 'perf', sessionId: 'sDE' }));
        return ok(base);
      }
      if (u.pathname.includes('/sessions/sCN/activity')) {
        return ok([row('v2', t('2026-11-09', 10), { eventType: 1, sessionId: 'sCN' })]);
      }
      return { ok: false, status: 404, json: async () => ({}) };
    });

    const withoutPerf = await collectDailyReport({ fetch: makeFetch(false), baseUrl: 'https://umami.test', websiteId: '7', username: 'u', password: 'p', day: '2026-11-09', registry: { active: null, experiments: [] } });
    const withPerf = await collectDailyReport({ fetch: makeFetch(true), baseUrl: 'https://umami.test', websiteId: '7', username: 'u', password: 'p', day: '2026-11-09', registry: { active: null, experiments: [] } });

    expect(withPerf.overview).toEqual(withoutPerf.overview);
    expect(withPerf.loadingSpeed.botsExcluded).toBe(5);
    const pinsFirst = withPerf.loadingSpeed.metrics.find((m: any) => m.key === 'pinsFirst');
    expect(pinsFirst.last7).toEqual({ n: 30, p75: 1100, enoughData: true });
  });
});
