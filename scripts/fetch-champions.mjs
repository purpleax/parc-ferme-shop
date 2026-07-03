#!/usr/bin/env node
/**
 * One-time setup: downloads openly licensed headshots of every F1 World
 * Champion into server/public/champions/. Each driver's English Wikipedia
 * lead (infobox) image is looked up first — that reliably identifies the
 * right person — then the file's licensing metadata is fetched from
 * Wikimedia Commons. Drivers whose lead image is not on Commons (e.g.
 * fair-use images) fall back to a Commons portrait search.
 *
 *   node scripts/fetch-champions.mjs           # fetch missing headshots
 *   node scripts/fetch-champions.mjs --force   # re-fetch everything
 *
 * The client falls back to a generated SVG avatar for any missing file, so
 * this script is best-effort and re-runnable. Sources and attribution are
 * recorded in server/public/champions/sources.json.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT_DIR = path.join(__dirname, '..', 'server', 'public', 'champions');
const FORCE = process.argv.includes('--force');
const UA = 'ParcFermeDemoStore/1.0 (security demo seed script)';
const THUMB_WIDTH = 640;

// slug (used by the client) → English Wikipedia article title
const CHAMPIONS = [
  { slug: 'giuseppe-farina', title: 'Nino Farina' },
  { slug: 'juan-manuel-fangio', title: 'Juan Manuel Fangio' },
  { slug: 'alberto-ascari', title: 'Alberto Ascari' },
  { slug: 'mike-hawthorn', title: 'Mike Hawthorn' },
  { slug: 'jack-brabham', title: 'Jack Brabham' },
  { slug: 'phil-hill', title: 'Phil Hill' },
  { slug: 'graham-hill', title: 'Graham Hill' },
  { slug: 'jim-clark', title: 'Jim Clark' },
  { slug: 'john-surtees', title: 'John Surtees' },
  { slug: 'denny-hulme', title: 'Denny Hulme' },
  { slug: 'jackie-stewart', title: 'Jackie Stewart' },
  { slug: 'jochen-rindt', title: 'Jochen Rindt' },
  { slug: 'emerson-fittipaldi', title: 'Emerson Fittipaldi' },
  { slug: 'niki-lauda', title: 'Niki Lauda' },
  { slug: 'james-hunt', title: 'James Hunt' },
  { slug: 'mario-andretti', title: 'Mario Andretti' },
  { slug: 'jody-scheckter', title: 'Jody Scheckter' },
  { slug: 'alan-jones', title: 'Alan Jones (racing driver)' },
  { slug: 'nelson-piquet', title: 'Nelson Piquet' },
  { slug: 'keke-rosberg', title: 'Keke Rosberg' },
  { slug: 'alain-prost', title: 'Alain Prost' },
  { slug: 'ayrton-senna', title: 'Ayrton Senna' },
  { slug: 'nigel-mansell', title: 'Nigel Mansell' },
  { slug: 'michael-schumacher', title: 'Michael Schumacher' },
  { slug: 'damon-hill', title: 'Damon Hill' },
  { slug: 'jacques-villeneuve', title: 'Jacques Villeneuve' },
  { slug: 'mika-hakkinen', title: 'Mika Häkkinen' },
  { slug: 'fernando-alonso', title: 'Fernando Alonso' },
  { slug: 'kimi-raikkonen', title: 'Kimi Räikkönen' },
  { slug: 'lewis-hamilton', title: 'Lewis Hamilton' },
  { slug: 'jenson-button', title: 'Jenson Button' },
  { slug: 'sebastian-vettel', title: 'Sebastian Vettel' },
  { slug: 'nico-rosberg', title: 'Nico Rosberg' },
  { slug: 'max-verstappen', title: 'Max Verstappen' },
  { slug: 'lando-norris', title: 'Lando Norris' },
];

async function api(base, params) {
  const url = new URL(base);
  url.search = new URLSearchParams({ format: 'json', ...params }).toString();
  let res;
  for (let attempt = 0; ; attempt++) {
    res = await fetch(url, { headers: { 'User-Agent': UA } });
    if (res.status === 429 && attempt < 5) {
      await new Promise((r) => setTimeout(r, 10_000));
      continue;
    }
    break;
  }
  if (!res.ok) throw new Error(`${new URL(base).host} API ${res.status}`);
  return res.json();
}

// The article's lead/infobox image file name — identifies the right person.
async function wikipediaLeadImage(title) {
  const data = await api('https://en.wikipedia.org/w/api.php', {
    action: 'query',
    titles: title,
    prop: 'pageimages',
    piprop: 'name',
    redirects: '1',
  });
  const page = Object.values(data?.query?.pages ?? {})[0];
  return page?.pageimage ?? null; // e.g. "Lewis Hamilton 2016 Malaysia 2.jpg"
}

// Commons imageinfo (thumb URL + licensing) for a specific file.
async function commonsFileInfo(fileName) {
  const data = await api('https://commons.wikimedia.org/w/api.php', {
    action: 'query',
    titles: `File:${fileName}`,
    prop: 'imageinfo',
    iiprop: 'url|size|mime|extmetadata',
    iiurlwidth: String(THUMB_WIDTH),
  });
  const page = Object.values(data?.query?.pages ?? {})[0];
  return page?.imageinfo?.[0] ?? null; // null → file not on Commons (fair use)
}

// Fallback: portrait-shaped Commons search results for the driver's name.
async function commonsSearch(query) {
  const data = await api('https://commons.wikimedia.org/w/api.php', {
    action: 'query',
    generator: 'search',
    gsrsearch: `filetype:bitmap ${query}`,
    gsrnamespace: '6',
    gsrlimit: '25',
    prop: 'imageinfo',
    iiprop: 'url|size|mime|extmetadata',
    iiurlwidth: String(THUMB_WIDTH),
  });
  const pages = Object.values(data?.query?.pages ?? {});
  pages.sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
  return pages
    .map((p) => p.imageinfo?.[0])
    .filter(Boolean)
    .filter((ii) => ii.width >= 300)
    .filter((ii) => {
      const ratio = ii.width / ii.height;
      return ratio > 0.5 && ratio < 1.3; // portrait-ish
    });
}

async function download(url, dest) {
  const res = await fetch(url, { headers: { 'User-Agent': UA } });
  if (!res.ok) throw new Error(`download ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length < 5_000) throw new Error('file too small');
  fs.writeFileSync(dest, buf);
  return buf.length;
}

function extFor(info) {
  const url = info.thumburl ?? info.url;
  const m = /\.(jpe?g|png|webp)(\?|$)/i.exec(url);
  return m ? m[1].toLowerCase().replace('jpeg', 'jpg') : 'jpg';
}

fs.mkdirSync(OUT_DIR, { recursive: true });
const sourcesPath = path.join(OUT_DIR, 'sources.json');
const sources = fs.existsSync(sourcesPath) ? JSON.parse(fs.readFileSync(sourcesPath, 'utf8')) : {};

let ok = 0;
let skipped = 0;
let failed = 0;

for (const { slug, title } of CHAMPIONS) {
  const already = ['jpg', 'jpeg', 'png', 'webp'].some((ext) =>
    fs.existsSync(path.join(OUT_DIR, `${slug}.${ext}`))
  );
  if (!FORCE && already) {
    skipped++;
    continue;
  }
  try {
    let info = null;
    let via = 'wikipedia lead image';
    const leadFile = await wikipediaLeadImage(title);
    if (leadFile) info = await commonsFileInfo(leadFile);
    if (!info) {
      via = 'commons search';
      info = (await commonsSearch(`${title.replace(/ \(.*\)$/, '')} portrait`))[0] ?? null;
    }
    if (!info) throw new Error('no freely licensed image found');

    const url = info.thumburl ?? info.url;
    const dest = path.join(OUT_DIR, `${slug}.${extFor(info)}`);
    const bytes = await download(url, dest);
    const meta = info.extmetadata ?? {};
    sources[slug] = {
      url,
      descriptionUrl: info.descriptionurl,
      license: meta.LicenseShortName?.value ?? 'see description page',
      artist: (meta.Artist?.value ?? '').replace(/<[^>]+>/g, '').trim() || 'unknown',
      via,
    };
    console.log(`✔ ${slug} (${Math.round(bytes / 1024)} KB) — ${via}`);
    ok++;
  } catch (err) {
    console.log(`✘ ${slug} — ${err.message} (SVG avatar fallback will be used)`);
    failed++;
  }
  await new Promise((r) => setTimeout(r, 1500)); // be polite to the API
}

fs.writeFileSync(sourcesPath, JSON.stringify(sources, null, 2));
console.log(`\nDone: ${ok} fetched, ${skipped} already present, ${failed} fell back to SVG.`);
