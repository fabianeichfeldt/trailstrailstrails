/** Pure logic for build-osm-import.js: OSM ways -> one downhill track per named MTB trail. */
const JOIN_M = 20;      // way ends closer than this are the same junction
const ROUTE_M = 600;    // longest missing link looked up in the path network
const GAP_M = 80;       // gap closed with a straight line
const MIN_LENGTH_M = 250;
const MIN_DROP_M = 25;

const distM = (a, b) => Math.hypot((a[0] - b[0]) * 111000, (a[1] - b[1]) * 111000 * Math.cos(a[0] * Math.PI / 180));
const lengthM = pts => pts.slice(1).reduce((s, p, i) => s + distM(pts[i], p), 0);

const TRAIL_HIGHWAYS = ['path', 'track', 'footway', 'bridleway', 'cycleway'];
const BIKE_OK = ['yes', 'designated', 'permissive'];
const ends = pts => distM(pts[0], pts.at(-1));

function isClosedToBikes(tags) {
  return ['no', 'dismount', 'private'].includes(tags.bicycle) || tags.mtb === 'no'
    || (['no', 'private'].includes(tags.access) && !BIKE_OK.includes(tags.bicycle));
}

/** Somebody explicitly tagged it for bikes; a bare mtb:scale is also put on hiking paths. */
function isMtbWay(tags) {
  return !isClosedToBikes(tags)
    && (tags.bicycle === 'designated' || ['yes', 'designated'].includes(tags.mtb) || !!tags['mtb:name'] || !!tags['mtb:type']);
}

/** Shortest way along the mapped network between two points, or null when it is no plausible missing link. */
function createRouter(ways) {
  const key = p => `${p[0]},${p[1]}`;
  const graph = new Map();
  const link = (a, b, d) => { const k = key(a); if (!graph.has(k)) graph.set(k, []); graph.get(k).push([b, d]); };
  for (const w of ways) {
    if (!w.geometry || isClosedToBikes(w.tags)) continue;
    for (let i = 1; i < w.geometry.length; i++) {
      const a = [w.geometry[i - 1].lat, w.geometry[i - 1].lon], b = [w.geometry[i].lat, w.geometry[i].lon], d = distM(a, b);
      link(a, b, d); link(b, a, d);
    }
  }
  return (from, to) => {
    const max = Math.max(150, 1.6 * distM(from, to)), goal = key(to);
    const best = new Map([[key(from), 0]]), prev = new Map(), open = [[0, from]], done = new Set();
    while (open.length) {
      let m = 0;
      for (let i = 1; i < open.length; i++) if (open[i][0] < open[m][0]) m = i;
      const [d, p] = open.splice(m, 1)[0], k = key(p);
      if (done.has(k)) continue;
      done.add(k);
      if (k === goal) {
        const path = [p];
        for (let q = prev.get(k); q; q = prev.get(key(q))) path.unshift(q);
        return path;
      }
      for (const [q, step] of graph.get(k) ?? []) {
        const nd = d + step, qk = key(q);
        if (nd + distM(q, to) > max || nd >= (best.get(qk) ?? Infinity)) continue;
        best.set(qk, nd); prev.set(qk, p); open.push([nd, q]);
      }
    }
    return null;
  };
}

/** Joins pieces end to end: same junction first, then along mapped paths, then short straight gaps. Longest first. */
function chainWays(pieces, route = () => null) {
  const chains = pieces.map(p => ({ ids: p.ids, points: p.points.slice(), linked_m: 0 }));
  for (const [limit, routed] of [[JOIN_M, false], [ROUTE_M, true], [GAP_M, false]]) {
    const failed = new Set();
    for (;;) {
      let best = null;
      for (let i = 0; i < chains.length; i++) for (let j = i + 1; j < chains.length; j++) {
        for (const ri of [false, true]) for (const rj of [false, true]) {
          const A = chains[i].points, B = chains[j].points;
          const from = ri ? A[0] : A.at(-1), to = rj ? B.at(-1) : B[0], d = distM(from, to);
          if (d > limit || (best && d >= best.d) || failed.has(`${from}|${to}`)) continue;
          // A second line of the same trail would lead back to where the first one began.
          if (distM(ri ? A.at(-1) : A[0], rj ? B[0] : B.at(-1)) < 0.5 * Math.max(ends(A), ends(B))) continue;
          best = { d, i, j, ri, rj, from, to };
        }
      }
      if (!best) break;
      const via = routed ? route(best.from, best.to) : [];
      if (!via) { failed.add(`${best.from}|${best.to}`); continue; }
      const a = chains[best.i], b = chains[best.j];
      const pa = best.ri ? a.points.slice().reverse() : a.points, pb = best.rj ? b.points.slice().reverse() : b.points;
      const points = [...pa, ...via, ...pb].filter((p, i, all) => !i || distM(p, all[i - 1]) > 0.5);
      chains[best.i] = { ids: [...a.ids, ...b.ids], points, linked_m: a.linked_m + b.linked_m + (routed ? lengthM(via) : best.d) };
      chains.splice(best.j, 1);
    }
  }
  return chains.sort((a, b) => lengthM(b.points) - lengthM(a.points));
}

/** All ways of the area -> [{ name, wayIds, points, length_m, scales, flags }], one entry per connected section. */
function buildTrails(ways) {
  const groups = new Map();
  for (const w of ways) {
    const name = (w.tags['mtb:name'] || w.tags.name || '').trim();
    if (!name || !w.geometry || isClosedToBikes(w.tags)) continue;
    if (!TRAIL_HIGHWAYS.includes(w.tags.highway) && !w.tags['mtb:name']) continue;
    const key = name.toLowerCase();
    if (!groups.has(key)) groups.set(key, { name, ways: [] });
    groups.get(key).ways.push(w);
  }
  const route = createRouter(ways);
  const out = [];
  for (const { name, ways: ws } of groups.values()) {
    // A trail needs singletrack: groups of only tracks/service roads are access roads.
    if (!ws.some(w => ['path', 'footway', 'cycleway'].includes(w.tags.highway))) continue;
    const forBikes = ws.some(w => isMtbWay(w.tags));
    if (!forBikes && !ws.some(w => w.tags.highway === 'path' && w.tags['mtb:scale'])) continue;
    const chains = chainWays(ws.map(w => ({ ids: [w.id], points: w.geometry.map(p => [p.lat, p.lon]) })), route);
    const main = chains[0].points;
    const near = p => main.some(q => distM(p, q) < 40);
    chains.forEach((c, i) => {
      const length_m = Math.round(lengthM(c.points));
      if (length_m < MIN_LENGTH_M) return;
      const flags = [];
      if (c.linked_m > 30) flags.push(`${Math.round(c.linked_m)} m gap closed`);
      if (i) flags.push(near(c.points[0]) && near(c.points.at(-1)) ? 'variant of the main line?' : 'separate section');
      if (!forBikes) flags.push('no bike tag, hiking path?');
      if (/\b(old|vecchi[oa]|vecchio tracciato)\b/i.test(name)) flags.push('old variant?');
      if (/^(strada|via|vico|salita|localit|reg\.|lungomare)/i.test(name)) flags.push('road or climb?');
      if (/^sentiero/i.test(name) && forBikes) flags.push('hiking path?');
      const own = ws.filter(w => c.ids.includes(w.id));
      out.push({ name: i ? `${name} (${i + 1})` : name, wayIds: [...c.ids].sort((a, b) => a - b), points: c.points, length_m,
        scales: [...new Set(own.map(w => w.tags['mtb:scale']).filter(Boolean))].sort(), flags });
    });
  }
  return out;
}

/** Turns the track so it runs downhill; flags the ones where elevation does not decide it. */
function orientDownhill(trail, startEle, endEle) {
  const drop = Math.round(startEle - endEle);
  const flags = Math.abs(drop) < MIN_DROP_M ? [...trail.flags, `only ${Math.abs(drop)} m drop, check direction`] : trail.flags;
  return { ...trail, flags, drop_m: Math.abs(drop), points: drop < 0 ? trail.points.slice().reverse() : trail.points };
}

/** Flags that make a trail opt-in during review; a closed gap or separate section does not. */
const defaultSkip = flags => flags.some(f => /\?$|check direction/.test(f));

function nearestSpot(points, spots) {
  const mid = points[Math.floor(points.length / 2)];
  return spots.map(s => ({ ...s, distanceKm: Math.round(distM(mid, [s.lat, s.lng]) / 100) / 10 }))
    .sort((a, b) => a.distanceKm - b.distanceKm)[0];
}

module.exports = { isMtbWay, createRouter, chainWays, buildTrails, orientDownhill, defaultSkip, nearestSpot, lengthM };
