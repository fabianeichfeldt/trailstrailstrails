/** Pure logic for build-osm-import.js: OSM ways -> one downhill track per named MTB trail. */
const JOIN_M = 20;      // way ends closer than this are the same junction
const GAP_M = 80;       // short unnamed connector (road crossing) inside one trail
const MIN_LENGTH_M = 250;
const MIN_DROP_M = 25;

const distM = (a, b) => Math.hypot((a[0] - b[0]) * 111000, (a[1] - b[1]) * 111000 * Math.cos(a[0] * Math.PI / 180));
const lengthM = pts => pts.slice(1).reduce((s, p, i) => s + distM(pts[i], p), 0);

/** Only ways somebody explicitly tagged for bikes; a bare mtb:scale is also put on hiking paths. */
function isMtbWay(tags) {
  if (['no', 'dismount', 'private'].includes(tags.bicycle) || tags.mtb === 'no') return false;
  const allowed = ['yes', 'designated', 'permissive'];
  if (['no', 'private'].includes(tags.access) && !allowed.includes(tags.bicycle)) return false;
  return tags.bicycle === 'designated' || ['yes', 'designated'].includes(tags.mtb) || !!tags['mtb:name'] || !!tags['mtb:type'];
}

/** Joins ways end to end, nearest ends first. Returns chains, longest first. */
function chainWays(lines) {
  const chains = lines.map(l => l.slice());
  for (const limit of [JOIN_M, GAP_M]) {
    for (;;) {
      let best = null;
      for (let i = 0; i < chains.length; i++) for (let j = i + 1; j < chains.length; j++) {
        for (const ri of [false, true]) for (const rj of [false, true]) {
          const d = distM(ri ? chains[i][0] : chains[i].at(-1), rj ? chains[j].at(-1) : chains[j][0]);
          if (d <= limit && (!best || d < best.d)) best = { d, i, j, ri, rj };
        }
      }
      if (!best) break;
      const a = best.ri ? chains[best.i].slice().reverse() : chains[best.i];
      const b = best.rj ? chains[best.j].slice().reverse() : chains[best.j];
      chains[best.i] = a.concat(best.d < 1 ? b.slice(1) : b);
      chains.splice(best.j, 1);
    }
  }
  return chains.sort((a, b) => lengthM(b) - lengthM(a));
}

/** Overpass ways -> [{ name, wayIds, points, length_m, scales, flags }] */
function buildTrails(ways) {
  const groups = new Map();
  for (const w of ways) {
    const name = (w.tags['mtb:name'] || w.tags.name || '').trim();
    if (!name || !w.geometry || !isMtbWay(w.tags)) continue;
    const key = name.toLowerCase();
    if (!groups.has(key)) groups.set(key, { name, ways: [] });
    groups.get(key).ways.push(w);
  }
  const out = [];
  for (const { name, ways: ws } of groups.values()) {
    // A trail needs singletrack: groups of only tracks/service roads are access roads.
    if (!ws.some(w => ['path', 'footway', 'cycleway'].includes(w.tags.highway))) continue;
    const chains = chainWays(ws.map(w => w.geometry.map(p => [p.lat, p.lon])));
    const points = chains[0], length_m = Math.round(lengthM(points));
    if (length_m < MIN_LENGTH_M) continue;
    const flags = [];
    const rest = Math.round(chains.slice(1).reduce((s, c) => s + lengthM(c), 0));
    if (rest > 50) flags.push(`${rest} m not connected, left out`);
    if (/\b(old|vecchi[oa]|vecchio tracciato)\b/i.test(name)) flags.push('old variant?');
    if (/^(strada|via|vico|salita|localit|reg\.)/i.test(name)) flags.push('road or climb?');
    if (/^sentiero/i.test(name)) flags.push('hiking path?');
    const scales = [...new Set(ws.map(w => w.tags['mtb:scale']).filter(Boolean))].sort();
    out.push({ name, wayIds: ws.map(w => w.id).sort((a, b) => a - b), points, length_m, scales, flags });
  }
  return out;
}

/** Turns the track so it runs downhill; flags the ones where elevation does not decide it. */
function orientDownhill(trail, startEle, endEle) {
  const drop = Math.round(startEle - endEle);
  const flags = Math.abs(drop) < MIN_DROP_M ? [...trail.flags, `only ${Math.abs(drop)} m drop, check direction`] : trail.flags;
  return { ...trail, flags, drop_m: Math.abs(drop), points: drop < 0 ? trail.points.slice().reverse() : trail.points };
}

/** Flags that make a trail opt-in during review; a left-out side piece alone does not. */
const defaultSkip = flags => flags.some(f => /\?$|check direction/.test(f));

function nearestSpot(points, spots) {
  const mid = points[Math.floor(points.length / 2)];
  return spots.map(s => ({ ...s, distanceKm: Math.round(distM(mid, [s.lat, s.lng]) / 100) / 10 }))
    .sort((a, b) => a.distanceKm - b.distanceKm)[0];
}

module.exports = { isMtbWay, chainWays, buildTrails, orientDownhill, defaultSkip, nearestSpot, lengthM };
