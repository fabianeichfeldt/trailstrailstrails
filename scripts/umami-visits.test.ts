import { describe, expect, it, vi } from 'vitest';
import { COUNTED_ACTIONS } from '../app/analytics/engagementRules';
// @ts-expect-error plain .mjs
import * as lib from './umami-visits.mjs';

const { fetchVisits, fetchPerfEvents, groupIntoVisits, countActions, summariseVisits, groupByTag, ENGAGEMENT_RULES, EXCLUDED_COUNTRIES, isBotVisit, filterBotVisits, botNote, landedOn } = lib;

let n = 0;
const act = (visitId: string, sec: number, o: Record<string, unknown> = {}) => ({
  id: `e${n++}`, visitId, sessionId: `s-${visitId}`, createdAt: new Date(1_700_000_000_000 + sec * 1000).toISOString(),
  urlPath: '/map', tag: null, eventType: 2, eventName: null, ...o,
});
const pv = (v: string, sec: number, o = {}) => act(v, sec, { eventType: 1, ...o });
const ev = (v: string, sec: number, name: string, o = {}) => act(v, sec, { eventName: name, ...o });
const visit = (acts: any[]) => groupIntoVisits(acts)[0];

describe('groupIntoVisits', () => {
  it('groups by visitId across sessions, sorts events, picks the majority tag', () => {
    const vs = groupIntoVisits([
      ev('v1', 5, 'search', { tag: 'e:b', sessionId: 'sX' }),
      pv('v1', 0, { tag: 'e:a' }),
      ev('v1', 9, 'like', { tag: 'e:b' }),
      pv('v2', 100),
    ]);
    expect(vs).toHaveLength(2);
    expect(vs[0].tag).toBe('e:b');
    expect(vs[0].events.map((e: any) => e.type)).toEqual(['pageview', 'event', 'event']);
    expect(vs[0].startedAt).toBeLessThan(vs[0].endedAt);
    expect(vs[1].tag).toBeNull();
  });

  it('skips /embed/ events', () => {
    const vs = groupIntoVisits([pv('v1', 0, { urlPath: '/embed/tok' }), pv('v2', 0)]);
    expect(vs.map((v: any) => v.visitId)).toEqual(['v2']);
  });

  it('drops perf events so they never create a visit or extend endedAt', () => {
    const vs = groupIntoVisits([
      pv('v1', 0),
      ev('v1', 30, 'perf', { urlQuery: 'page=map&pins=900' }),
      ev('v2', 10, 'perf', { urlQuery: 'page=map&pins=500' }),
    ]);
    expect(vs.map((v: any) => v.visitId)).toEqual(['v1']);
    expect(vs[0].endedAt).toBe(vs[0].startedAt);
    expect(vs[0].events).toHaveLength(1);
  });
});

describe('countActions', () => {
  it('merges spot_open within 5 s after map_pin_open or search', () => {
    expect(countActions(visit([pv('v', 0), ev('v', 1, 'map_pin_open'), ev('v', 5, 'spot_open')]))).toBe(1);
    expect(countActions(visit([pv('v', 0), ev('v', 1, 'search'), ev('v', 4, 'spot_open')]))).toBe(1);
  });
  it('counts a spot_open 6 s after the pin as a second action', () => {
    expect(countActions(visit([pv('v', 0), ev('v', 1, 'map_pin_open'), ev('v', 7, 'spot_open')]))).toBe(2);
  });
  it('never counts spot_land, active, engaged or pageviews', () => {
    expect(countActions(visit([pv('v', 0), pv('v', 1), ev('v', 2, 'spot_land'), ev('v', 3, 'active'), ev('v', 4, 'engaged')]))).toBe(0);
  });
  it('never counts the funnel events radar_open, locked_view, signup_start, signup_done', () => {
    const names = ['radar_open', 'locked_view', 'signup_start', 'signup_done'];
    expect(countActions(visit([pv('v', 0), ...names.map((n, i) => ev('v', 1 + i, n))]))).toBe(0);
    for (const n of names) expect(ENGAGEMENT_RULES.countedActions).not.toContain(n);
  });
  it('counts region_open, so a region link and the spot opened there make an engaged visit', () => {
    expect(countActions(visit([pv('v', 0), ev('v', 3, 'region_open'), ev('v', 6, 'spot_open')]))).toBe(2);
  });
  it('counts the same actions as the app', () => {
    expect([...ENGAGEMENT_RULES.countedActions].sort()).toEqual([...COUNTED_ACTIONS].sort());
  });
  it('exposes the rules in one place', () => {
    expect(ENGAGEMENT_RULES.minActionsEngaged).toBe(2);
    expect(ENGAGEMENT_RULES.countedActions).not.toContain('spot_land');
  });
});

describe('summariseVisits', () => {
  const bounce = [pv('b', 0)];
  const one = [pv('o', 0), ev('o', 1, 'like')];
  const two = [pv('t', 0), ev('t', 1, 'like'), ev('t', 2, 'share'), ev('t', 3, 'spot_land'), ev('t', 60, 'active')];
  const s = summariseVisits(groupIntoVisits([...bounce, ...one, ...two]));

  it('applies the engaged threshold and bounce rule', () => {
    expect(s.visits).toBe(3);
    expect(s.engagedVisits).toBe(1);
    expect(s.engagedRate).toBeCloseTo(1 / 3);
    expect(s.bounceRate).toBeCloseTo(1 / 3);
    expect(s.actionsPerVisit).toBeCloseTo(3 / 3);
    expect(s.spotViewsPerVisit).toBeCloseTo(1 / 3);
  });
  it('measures active time including heartbeats, with median and mean', () => {
    // durations 0, 1, 60
    expect(s.activeTimeMedian).toBe(1);
    expect(s.activeTimeMean).toBeCloseTo(61 / 3);
  });
  it('averages the middle pair for an even count and survives no visits', () => {
    expect(summariseVisits(groupIntoVisits([pv('a', 0), ev('a', 10, 'active'), pv('b', 0), ev('b', 20, 'active')])).activeTimeMedian).toBe(15);
    expect(summariseVisits([]).engagedRate).toBe(0);
  });

  it('gives identical summary numbers with and without perf events at 30 s', () => {
    const baseActs = [...bounce, ...one, ...two];
    const withPerf = [
      ...baseActs,
      ev('b', 30, 'perf', { urlQuery: 'page=map&pins=800' }),
      ev('o', 30, 'perf', { urlQuery: 'page=map&pins=900' }),
      ev('t', 30, 'perf', { urlQuery: 'page=spot&lcp=1200' }),
      ev('perf-only', 30, 'perf', { urlQuery: 'page=home' }),
    ];
    expect(summariseVisits(groupIntoVisits(withPerf))).toEqual(summariseVisits(groupIntoVisits(baseActs)));
    expect(ENGAGEMENT_RULES.countedActions).not.toContain('perf');
  });
});

describe('landedOn', () => {
  it('looks at the first page of the visit only', () => {
    const home = visit([pv('h', 0, { urlPath: '/?ref=x' }), pv('h', 5, { urlPath: '/map' })]);
    const later = visit([pv('l', 0, { urlPath: '/map' }), pv('l', 5, { urlPath: '/' })]);
    expect(landedOn(home, '/')).toBe(true);
    expect(landedOn(later, '/')).toBe(false);
  });
});

describe('groupByTag', () => {
  it('buckets by variant and ignores other tags', () => {
    const vs = groupIntoVisits([pv('a', 0, { tag: 'e:a' }), pv('b', 0, { tag: 'e:b' }), pv('c', 0, { tag: 'other:x' }), pv('d', 0)]);
    const g = groupByTag(vs, 'e:');
    expect(Object.keys(g).sort()).toEqual(['a', 'b']);
    expect(g.a).toHaveLength(1);
  });
});

describe('fetchVisits (mocked fetch)', () => {
  it('paginates sessions and honours the concurrency limit', async () => {
    const ids = Array.from({ length: 150 }, (_, i) => `s${i}`);
    let inFlight = 0;
    let maxInFlight = 0;
    const calls: string[] = [];
    const fetchMock = vi.fn(async (url: string, init: any) => {
      expect(init.headers.Authorization).toBe('Bearer tok');
      const u = new URL(url);
      calls.push(u.pathname + u.search);
      const ok = (b: unknown) => ({ ok: true, status: 200, json: async () => b });
      if (u.pathname.endsWith('/sessions')) {
        const page = Number(u.searchParams.get('page'));
        expect(u.searchParams.get('pageSize')).toBe('100');
        return ok({ data: ids.slice((page - 1) * 100, page * 100).map(id => ({ id })), count: 150, page, pageSize: 100 });
      }
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise(r => setTimeout(r, 1));
      inFlight--;
      const sid = u.pathname.split('/')[5];
      return ok([act(`v-${sid}`, 0, { eventType: 1, sessionId: sid })]);
    });
    const visits = await fetchVisits({ fetch: fetchMock, baseUrl: 'http://x', token: 'tok', websiteId: 'w', startAt: 1, endAt: 2, concurrency: 3 });
    expect(visits).toHaveLength(150);
    expect(calls.filter(c => c.includes('/sessions?'))).toHaveLength(2);
    expect(calls.filter(c => c.includes('/activity'))).toHaveLength(150);
    expect(maxInFlight).toBeLessThanOrEqual(3);
    expect(maxInFlight).toBeGreaterThan(1);
  });

  it('accepts a {data} activity wrapper and fails on HTTP errors', async () => {
    const f = vi.fn(async (url: string) => {
      const u = new URL(url);
      if (u.pathname.endsWith('/sessions')) return { ok: true, json: async () => ({ data: [{ id: 's' }], count: 1 }) };
      return { ok: true, json: async () => ({ data: [act('v', 0, { eventType: 1 })] }) };
    });
    expect(await fetchVisits({ fetch: f, baseUrl: 'http://x', token: 't', websiteId: 'w', startAt: 1, endAt: 2 })).toHaveLength(1);
    const bad = vi.fn(async () => ({ ok: false, status: 500, json: async () => ({}) }));
    await expect(fetchVisits({ fetch: bad, baseUrl: 'http://x', token: 't', websiteId: 'w', startAt: 1, endAt: 2 })).rejects.toThrow('500');
  });
});

describe('bot filter', () => {
  it('is data-driven by EXCLUDED_COUNTRIES', () => {
    expect(EXCLUDED_COUNTRIES).toEqual(['CN', 'US']);
    expect(isBotVisit({ country: 'CN' })).toBe(true);
    expect(isBotVisit({ country: 'US' })).toBe(true);
    expect(isBotVisit({ country: 'cn' })).toBe(true);
    expect(isBotVisit({ country: 'DE' })).toBe(false);
    expect(isBotVisit({ country: null })).toBe(false);
    expect(isBotVisit({})).toBe(false);
    expect(isBotVisit({ country: 'RU' }, ['CN', 'RU'])).toBe(true);
  });

  it('carries the session country onto visits and filters them out of the metrics', async () => {
    const sessions = [{ id: 'sCN', country: 'CN' }, { id: 'sDE', country: 'DE' }, { id: 'sNone' }];
    const f = vi.fn(async (url: string) => {
      const u = new URL(url);
      if (u.pathname.endsWith('/sessions')) return { ok: true, json: async () => ({ data: sessions, count: 3 }) };
      const sid = u.pathname.split('/')[5];
      const acts = sid === 'sDE'
        ? [pv('vDE', 0, { sessionId: sid }), ev('vDE', 1, 'like', { sessionId: sid }), ev('vDE', 2, 'share', { sessionId: sid })]
        : [pv(`v${sid}`, 0, { sessionId: sid })];
      return { ok: true, json: async () => acts };
    });
    const all = await fetchVisits({ fetch: f, baseUrl: 'http://x', token: 't', websiteId: 'w', startAt: 1, endAt: 2 });
    expect(all.map((v: any) => v.country).sort()).toEqual(['CN', 'DE', null]);
    const { visits, excluded } = filterBotVisits(all);
    expect(excluded).toBe(1);
    expect(visits).toHaveLength(2);
    // CN bounce would otherwise drag engaged rate to 1/3.
    expect(summariseVisits(all).engagedRate).toBeCloseTo(1 / 3);
    expect(summariseVisits(visits).engagedRate).toBe(0.5);
    expect(botNote(excluded)).toBe('Excluded 1 bot visits (CN, US)');
  });
});

describe('fetchPerfEvents', () => {
  it('pages /events?search=perf, keeps only eventType 2 perf rows, joins /sessions country and excludes bots', async () => {
    const calls: string[] = [];
    const f = vi.fn(async (url: string) => {
      const u = new URL(url);
      calls.push(u.pathname + u.search);
      const ok = (b: unknown) => ({ ok: true, status: 200, json: async () => b });
      if (u.pathname.endsWith('/events')) {
        expect(u.searchParams.get('search')).toBe('perf');
        return ok({
          count: 4,
          page: 1,
          pageSize: 500,
          data: [
            { id: '1', sessionId: 'sDE', createdAt: '2026-11-09T10:00:00Z', urlPath: '/map', urlQuery: 'page=map&pins=900&sw=0', eventType: 2, eventName: 'perf' },
            { id: '2', sessionId: 'sCN', createdAt: '2026-11-09T10:01:00Z', urlPath: '/map', urlQuery: 'page=map&pins=9999&sw=0', eventType: 2, eventName: 'perf' },
            // Search substring match on a pageview URL must be ignored.
            { id: '3', sessionId: 'sDE', createdAt: '2026-11-09T10:02:00Z', urlPath: '/perf-docs', urlQuery: '', eventType: 1, eventName: null },
            // Embed iframe row must be ignored.
            { id: '4', sessionId: 'sDE', createdAt: '2026-11-09T10:03:00Z', urlPath: '/embed/tok', urlQuery: 'page=other', eventType: 2, eventName: 'perf' },
          ],
        });
      }
      if (u.pathname.endsWith('/sessions')) {
        return ok({ count: 2, page: 1, pageSize: 500, data: [{ id: 'sDE', country: 'DE' }, { id: 'sCN', country: 'CN' }] });
      }
      return { ok: false, status: 404, json: async () => ({}) };
    });

    const res = await fetchPerfEvents({ fetch: f, baseUrl: 'http://x', token: 't', websiteId: 'w', startAt: 1, endAt: 2 });
    expect(res.excluded).toBe(1);
    expect(res.events).toHaveLength(1);
    expect(res.events[0]).toMatchObject({ sessionId: 'sDE', country: 'DE', urlQuery: 'page=map&pins=900&sw=0' });
    expect(calls.filter(c => c.includes('/sessions'))).toHaveLength(1);
  });

  it('skips fetching /sessions when there are no perf events', async () => {
    const calls: string[] = [];
    const f = vi.fn(async (url: string) => {
      calls.push(new URL(url).pathname);
      return { ok: true, status: 200, json: async () => ({ count: 0, page: 1, pageSize: 500, data: [] }) };
    });
    const res = await fetchPerfEvents({ fetch: f, baseUrl: 'http://x', token: 't', websiteId: 'w', startAt: 1, endAt: 2 });
    expect(res).toEqual({ events: [], excluded: 0 });
    expect(calls).toEqual(['/api/websites/w/events']);
  });
});
