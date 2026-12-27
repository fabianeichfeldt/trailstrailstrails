/**
 * Builds an import.json for import-external-trails.js from OpenStreetMap (ODbL). Writes files only, never the DB.
 *
 *   node build-osm-import.js <region.json> <outDir>
 *
 * Re-running keeps the review edits (HAND) of rated trails in an existing <outDir>/import.json. Spot ids come from region.json;
 * a skipped trail or a spot without id gets spot_id null, which the importer skips. review.html is the editor.
 */
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const { buildTrails, defaultSkip, orientDownhill, nearestSpot } = require('./osm-import-lib');

const UA = { 'User-Agent': 'osm-trail-import/1.0' };
const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const HAND = ['difficulty', 'difficulty_origin', 'difficulty_evidence', 'direction', 'on_conflict', 'spot_key', 'skip'];

async function getJson(url, init) {
  let res = await fetch(url, init);
  if (res.status === 429) { // Open-Meteo limits per minute
    await new Promise(r => setTimeout(r, 65000));
    res = await fetch(url, init);
  }
  if (!res.ok) throw new Error(`${new URL(url).host} ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return res.json();
}

async function elevations(points) {
  const out = [];
  for (let i = 0; i < points.length; i += 100) {
    const part = points.slice(i, i + 100);
    const j = await getJson(`https://api.open-meteo.com/v1/elevation?latitude=${part.map(p => p[0]).join()}&longitude=${part.map(p => p[1]).join()}`);
    out.push(...j.elevation);
  }
  return out;
}

(async () => {
  const [regionFile, outDir] = process.argv.slice(2);
  if (!regionFile || !outDir) throw new Error('usage: node build-osm-import.js <region.json> <outDir>');
  const region = JSON.parse(fs.readFileSync(regionFile, 'utf8'));
  const box = region.bbox.join(',');
  const query = `[out:json][timeout:120];(way["highway"~"^(path|track|footway|bridleway|cycleway|service|unclassified|residential|tertiary)$"](${box});way["highway"]["mtb:name"](${box}););out tags geom;`;
  const osm = await getJson('https://overpass-api.de/api/interpreter', { method: 'POST', headers: UA, body: new URLSearchParams({ data: query }) });
  // Overpass reports timeouts as 200 with a remark; stop before the reviewed files are overwritten.
  if (osm.remark || !osm.elements?.length) throw new Error(`Overpass: ${osm.remark ?? 'no ways in the area'}`);
  let trails = buildTrails(osm.elements);
  const ele = await elevations(trails.flatMap(t => [t.points[0], t.points.at(-1)]));
  trails = trails.map((t, i) => orientDownhill(t, ele[2 * i], ele[2 * i + 1]));

  const outFile = path.join(outDir, 'import.json');
  const old = new Map(fs.existsSync(outFile) ? JSON.parse(fs.readFileSync(outFile, 'utf8')).entries.filter(e => e.difficulty).map(e => [e.source_id, e]) : []);
  fs.rmSync(path.join(outDir, 'gpx'), { recursive: true, force: true }); // generated below
  fs.mkdirSync(path.join(outDir, 'gpx'), { recursive: true });
  const entries = [];
  for (const t of trails) {
    const spot = nearestSpot(t.points, region.spots);
    if (spot.distanceKm > region.maxSpotKm) continue;
    const source_id = `way/${t.wayIds[0]}`;
    const r = p => p.map(n => n.toFixed(4)).join(',');
    const gpx = `gpx/way_${t.wayIds[0]}.gpx`;
    fs.writeFileSync(path.join(outDir, gpx), `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="OpenStreetMap contributors (ODbL)" xmlns="http://www.topografix.com/GPX/1/1"><trk><name>${esc(t.name)}</name><trkseg>
${t.points.map(p => `<trkpt lat="${p[0]}" lon="${p[1]}"/>`).join('\n')}
</trkseg></trk></gpx>\n`);
    // The lowest way id can change when a trail gains a piece.
    const prev = t.wayIds.map(id => old.get(`way/${id}`)).find(Boolean) ?? {};
    const entry = {
      source_id, fingerprint: `${r(t.points[0])}|${r(t.points.at(-1))}|${Math.round(t.length_m / 10) * 10}`, change: 'new',
      name: t.name, spot_id: null, difficulty: null, difficulty_origin: null, difficulty_evidence: null,
      direction: 'one-way-down', on_conflict: 'skip', gpx, length_m: t.length_m,
      // Review help only, ignored by the importer.
      spot_key: spot.key, skip: defaultSkip(t.flags), drop_m: t.drop_m, osm_scale: t.scales.join('/') || null, osm_ways: t.wayIds, flags: t.flags,
      ...Object.fromEntries(HAND.filter(k => prev[k] != null).map(k => [k, prev[k]])),
    };
    entry.spot_id = entry.skip ? null : region.spots.find(s => s.key === entry.spot_key)?.id ?? null;
    entries.push(entry);
  }
  entries.sort((a, b) => a.spot_key.localeCompare(b.spot_key) || a.name.localeCompare(b.name));
  const file = {
    source: 'osm', source_label: '© OpenStreetMap contributors (ODbL)',
    dataset: { file: `overpass ${osm.osm3s?.timestamp_osm_base ?? ''}`, sha256: crypto.createHash('sha256').update(JSON.stringify(osm.elements)).digest('hex') },
    generated_at: new Date().toISOString(), entries,
  };
  fs.writeFileSync(outFile, JSON.stringify(file, null, 2) + '\n');
  const kept = new Set(entries.map(e => e.source_id));
  const lines = Object.fromEntries(trails.filter(t => kept.has(`way/${t.wayIds[0]}`)).map(t => [`way/${t.wayIds[0]}`, t.points]));
  const data = JSON.stringify({ file, lines, spots: region.spots }).replace(/</g, '\\u003c');
  fs.writeFileSync(path.join(outDir, 'review.html'),
    fs.readFileSync(path.join(__dirname, 'osm-review-template.html'), 'utf8').replace('/*DATA*/null', () => data));
  for (const s of region.spots) console.log(`${s.name}: ${entries.filter(e => e.spot_key === s.key).length}`);
  console.log(`wrote ${outFile}`);
})().catch(err => { console.error(err.message); process.exit(1); });
