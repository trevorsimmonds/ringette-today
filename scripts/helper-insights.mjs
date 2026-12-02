// What the live-score helper's own logs say about how the app is used, from
// Cloudflare: devices, places, which games people followed, sessions,
// response times. Reads Cloudflare's Workers Logs (kept about 3 days on the
// free plan) plus the 7-day request counts. Nothing is added to the helper or
// the app, and IP addresses are never printed: the "devices" figure is an
// estimate from device type + browser + city, not a count of people.
//
//   node scripts/helper-insights.mjs              last 7 days (Cloudflare keeps these logs 3–7 days)
//   node scripts/helper-insights.mjs --days 1
//   node scripts/helper-insights.mjs --json       the summary as JSON
//   node scripts/helper-insights.mjs --sample     one log entry (IP addresses removed), to see the fields
//
// Each run also saves its report in stats/ (kept out of git):
//   stats/helper-insights.html (the report as a page: open it in a browser),
//   stats/helper-insights.txt (latest report), stats/helper-insights.json
//   (latest summary), and stats/helper-insights-YYYY-MM-DD.txt (one per day).
//
// Needs CF_ACCOUNT_ID and CF_API_TOKEN (environment, or worker/.stats.env).
// The token needs: Account › Workers Observability (to read the logs) and
// Account › Account Analytics › Read (for the 7-day counts).
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { htmlReport } from './helper-insights-html.mjs';

const WORKER = 'ringette-live';
const TZ = 'America/Toronto';
const API = 'https://api.cloudflare.com/client/v4';
const ROOT = new URL('../', import.meta.url);
const SESSION_GAP_MS = 15 * 60000;  // a new session after 15 minutes without requests
const PRIVATE_HEADERS = /^(cf-connecting-ip|cf-connecting-ipv6|x-forwarded-for|x-real-ip|true-client-ip|cf-ray|cookie|authorization|cf-ipcountry)$/i;

// ---------- settings ----------
export async function settings(env = process.env) {
  const out = { account: env.CF_ACCOUNT_ID, token: env.CF_API_TOKEN };
  try {
    for (const line of (await readFile(new URL('worker/.stats.env', ROOT), 'utf8')).split('\n')) {
      const m = /^\s*(CF_ACCOUNT_ID|CF_API_TOKEN)\s*=\s*"?([^"\s]+)"?\s*$/.exec(line);
      if (m) out[m[1] === 'CF_ACCOUNT_ID' ? 'account' : 'token'] ||= m[2];
    }
  } catch { /* no file */ }
  return out;
}

// ---------- reading the logs ----------
async function api(path, body, { token, fetchFn }) {
  const res = await fetchFn(`${API}${path}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok || j.success === false || (j.errors && j.errors.length)) {
    const msg = (j.errors || []).map((e) => e.message || JSON.stringify(e)).join('; ') || `HTTP ${res.status}`;
    const err = new Error(msg);
    err.status = res.status;
    throw err;
  }
  return j;
}

// The events list, wherever this API version puts it.
function eventsOf(j) {
  const r = j.result ?? j;
  for (const c of [r?.events?.events, r?.events, r?.invocations, r?.data, r]) if (Array.isArray(c)) return c;
  if (r?.invocations && typeof r.invocations === 'object') return Object.values(r.invocations).flat();
  return [];
}

// All the helper's invocation logs between from and to. Cloudflare returns at
// most 2000 per query, so the time range is split until each piece fits.
export async function fetchEvents({ account, token, from, to, fetchFn = fetch, limit = 2000, log = null }) {
  const all = [];
  // Ask in 6-hour pieces: one query over several days can come back short.
  const pieces = [];
  for (let a = from; a < to; a += 6 * 3600000) pieces.push([a, Math.min(to, a + 6 * 3600000)]);
  let calls = 0;
  while (pieces.length) {
    const [a, b] = pieces.shift();
    if (++calls > 400) throw new Error('too many log queries; try fewer --days');
    const j = await api(`/accounts/${account}/workers/observability/telemetry/query`, {
      queryId: 'ringette-helper-insights', timeframe: { from: a, to: b }, view: 'events', limit, dry: true,
      parameters: {
        datasets: ['cloudflare-workers'],
        filters: [{ key: '$metadata.service', operation: 'eq', type: 'string', value: WORKER }],
        filterCombination: 'and',
      },
    }, { token, fetchFn });
    const ev = eventsOf(j);
    if (log) log.push(`${new Date(a).toISOString()} → ${new Date(b).toISOString()}: ${ev.length} entries${ev.length && !Array.isArray(j.result?.events?.events) ? ` (result keys: ${Object.keys(j.result || {}).join(', ')})` : ''}`);
    if (ev.length >= limit && b - a > 60000) {
      const mid = Math.floor((a + b) / 2);
      pieces.unshift([a, mid], [mid, b]);
    } else all.push(...ev);
  }
  return all;
}

// The 7-day request counts per hour (Account Analytics).
const HOURS_QUERY = `query H($account: string!, $start: Time!, $end: Time!, $script: string!) {
  viewer { accounts(filter: { accountTag: $account }) {
    workersInvocationsAdaptive(limit: 10000, filter: { scriptName: $script, datetime_geq: $start, datetime_leq: $end }, orderBy: [datetimeHour_ASC]) {
      dimensions { datetimeHour status }
      sum { requests errors subrequests }
      quantiles { cpuTimeP50 cpuTimeP99 }
    }
  } }
}`;
export async function fetchHourly({ account, token, days, now = new Date(), fetchFn = fetch }) {
  const j = await api('/graphql', {
    query: HOURS_QUERY,
    variables: { account, script: WORKER, start: new Date(now.getTime() - days * 86400000).toISOString(), end: now.toISOString() },
  }, { token, fetchFn });
  return j.data?.viewer?.accounts?.[0]?.workersInvocationsAdaptive || [];
}

// ---------- making sense of one log entry ----------
const get = (o, path) => path.split('.').reduce((x, k) => (x == null ? undefined : x[k]), o);
const first = (o, paths) => { for (const p of paths) { const v = get(o, p); if (v != null && v !== '') return v; } return undefined; };
function headerOf(headers, name) {
  if (!headers) return undefined;
  if (Array.isArray(headers)) { const h = headers.find((x) => String(x[0] ?? x.name).toLowerCase() === name); return h && (h[1] ?? h.value); }
  for (const [k, v] of Object.entries(headers)) if (k.toLowerCase() === name) return v;
  return undefined;
}

export function parseEvent(e) {
  const w = e.$workers || e.workers || {};
  const req = first(e, ['$workers.event.request', 'event.request', 'source.request', '$workers.request']) || {};
  const res = first(e, ['$workers.event.response', 'event.response', 'source.response']) || {};
  const cf = req.cf || first(e, ['$workers.event.request.cf', 'source.cf']) || {};
  const md = e.$metadata || e.metadata || {};
  let url = req.url || md.url;
  if (!url && typeof md.message === 'string') url = (/(https?:\/\/\S+)/.exec(md.message) || [])[1];
  const ts = Number(first(e, ['timestamp', '$metadata.startTime', '$workers.eventTimestamp', 'eventTimestamp'])) || Date.parse(first(e, ['timestamp', '$metadata.timestamp']) || '') || null;
  return {
    ts,
    url: url || null,
    method: req.method || null,
    ua: headerOf(req.headers, 'user-agent') || null,
    origin: headerOf(req.headers, 'origin') || headerOf(req.headers, 'referer') || null,
    country: cf.country || null, region: cf.region || null, city: cf.city || null, colo: cf.colo || null,
    asn: cf.asn || null, asOrg: cf.asOrganization || null, timezone: cf.timezone || null,
    status: Number(res.status ?? md.statusCode) || null,
    outcome: w.outcome || md.outcome || null,
    wallMs: Number(w.wallTimeMs ?? md.duration) || null,
    cpuMs: Number(w.cpuTimeMs) || null,
    isInvocation: !!(url || req.method) && (md.type ? /worker-event|cf-worker/i.test(md.type) || md.type === 'cf-worker-event' : true),
  };
}

// A log entry with IP addresses and other private headers removed (--sample).
export function redact(e) {
  return JSON.parse(JSON.stringify(e, (k, v) => {
    if (PRIVATE_HEADERS.test(k)) return '[removed]';
    if (typeof v === 'string' && /^(\d{1,3}\.){3}\d{1,3}$|^[0-9a-f:]{8,}$/i.test(v) && /ip|addr|client/i.test(k)) return '[removed]';
    if (Array.isArray(v) && v.length === 2 && typeof v[0] === 'string' && PRIVATE_HEADERS.test(v[0])) return [v[0], '[removed]'];
    return v;
  }));
}

export function device(ua) {
  if (!ua) return { os: 'Unknown', browser: 'Unknown', kind: 'unknown' };
  if (/Googlebot|bingbot|bot\b|crawler|spider/i.test(ua)) return { os: 'Bot', browser: (/(\w*bot)/i.exec(ua) || [])[1] || 'Bot', kind: 'bot' };
  if (/HeadlessChrome|Playwright/i.test(ua)) return { os: 'Test browser', browser: 'Headless Chrome', kind: 'test' };
  if (/\bClaude\//.test(ua) || /Electron/.test(ua)) return { os: /Mac/.test(ua) ? 'macOS' : 'Desktop', browser: 'Claude app browser', kind: 'claude' };
  if (/^(curl|node|undici|wget|python)/i.test(ua)) return { os: 'Script', browser: ua.split('/')[0], kind: 'script' };
  const os = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? (/Mobile/.test(ua) ? 'Android phone' : 'Android tablet')
    : /Macintosh|Mac OS X/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : /CrOS/.test(ua) ? 'Chromebook' : /Linux/.test(ua) ? 'Linux' : 'Other';
  const browser = /CriOS/.test(ua) ? 'Chrome' : /FxiOS|Firefox/.test(ua) ? 'Firefox' : /EdgiOS|Edg\//.test(ua) ? 'Edge'
    : /SamsungBrowser/.test(ua) ? 'Samsung Internet' : /GSA\//.test(ua) ? 'Google app' : /FBAN|FBAV|Instagram/.test(ua) ? 'Facebook/Instagram in-app'
    : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) && /Version\//.test(ua) ? 'Safari'
    : /(iPhone|iPad)/.test(ua) && /AppleWebKit/.test(ua) ? 'Home-screen app or in-app browser' : 'Other';
  return { os, browser, kind: 'person' };
}

// Which games a request asked about: "fredericton:2129283", "pt:23669:425116".
export function gamesAsked(url) {
  if (!url) return [];
  try {
    const u = new URL(url);
    let m = /^\/game\/([a-z]+)\/(\d+)$/.exec(u.pathname);
    if (m) return [`${m[1]}:${m[2]}`];
    if (u.pathname === '/games') return (u.searchParams.get('g') || '').split(',').filter(Boolean);
    m = /^\/pt\/(\d+)$/.exec(u.pathname);
    if (m) return (u.searchParams.get('g') || '').split(',').filter(Boolean).map((n) => `pt:${m[1]}:${n}`);
  } catch { /* not a URL */ }
  return [];
}
const endpointOf = (url) => { try { const p = new URL(url).pathname; return p === '/' ? 'health check /' : p.startsWith('/pt/') ? '/pt (Quebec tournaments)' : p.startsWith('/game/') ? '/game (one game)' : p === '/games' ? '/games (RAMP games)' : `other ${p}`; } catch { return 'unknown'; } };
const originOf = (o) => (!o ? 'no origin (direct visit, bot or script)' : /trevorsimmonds\.github\.io/.test(o) ? 'the live app (github.io)' : /localhost|127\.0\.0\.1/.test(o) ? 'local testing (localhost)' : o.replace(/^https?:\/\//, '').replace(/\/.*$/, ''));

// ---------- game names, from the app's own data files ----------
export async function gameNames(root = ROOT, { history = false } = {}) {
  const names = new Map();
  const read = async (f) => { try { return JSON.parse(await readFile(new URL(f, root), 'utf8')); } catch { return null; } };
  // Finished tournaments drop out of the data files; earlier versions in git still have them.
  if (history) {
    const { execFileSync } = await import('node:child_process');
    const cwd = new URL('.', root).pathname;
    for (const file of ['planitournoi.json', 'ramp.json']) {
      let revs = [];
      try { revs = execFileSync('git', ['log', '--format=%H', '-n', '12', '--since=21 days ago', '--', file], { cwd, encoding: 'utf8' }).split('\n').filter(Boolean); } catch { /* not a git folder */ }
      for (const rev of revs.reverse()) {
        try { addNames(names, file, JSON.parse(execFileSync('git', ['show', `${rev}:${file}`], { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })), await read('tournaments.json')); } catch { /* skip */ }
      }
    }
  }
  addNames(names, 'ramp.json', await read('ramp.json'), await read('tournaments.json'));
  addNames(names, 'planitournoi.json', await read('planitournoi.json'));
  return names;
}
function addNames(names, file, data, toursFile) {
  if (!data) return;
  if (file === 'planitournoi.json') {
    for (const t of data.tournaments || []) for (const g of t.games || []) {
      const n = `${(g.date || '').slice(5).replace('-', '/')} ${g.home?.name || '?'} vs ${g.away?.name || '?'} · ${t.name}`;
      if (g.gameId) names.set(`pt:${t.id}:${g.gameId}`, n);
      if (g.num != null) names.set(`pt:${t.id}:${g.num}`, n);
    }
    return;
  }
  const ramp = data;
  const tours = toursFile?.tournaments || [];
  const siteOf = (t) => (/fredericton/i.test(t?.site || t?.city || '') ? 'fredericton' : 'ontario');
  const label = (g, where) => `${(g.sDate || '').slice(5, 10).replace('-', '/')} ${g.HomeTeamName || '?'} vs ${g.AwayTeamName || '?'}${where ? ` · ${where}` : ''}`;
  for (const [key, lg] of Object.entries(ramp?.leagues || {})) for (const g of lg.games || []) names.set(`${key}:${g.GID}`, label(g, key.toUpperCase()));
  for (const [aid, t] of Object.entries(ramp?.tournaments || {})) {
    const meta = tours.find((x) => String(x.aid) === aid);
    for (const g of t.games || []) names.set(`${siteOf(meta)}:${g.GID}`, label(g, meta?.short || meta?.name || `tournament ${aid}`));
  }
}

// ---------- the summary ----------
const pct = (xs, p) => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; };
const inc = (m, k, n = 1) => m.set(k, (m.get(k) || 0) + n);
const dayKey = (ts) => new Date(ts).toLocaleDateString('en-CA', { timeZone: TZ, weekday: 'short', month: 'short', day: 'numeric' });

export function summarize(events, names = new Map()) {
  const rows = events.map(parseEvent).filter((r) => r.isInvocation && r.ts).sort((a, b) => a.ts - b.ts);
  const devKey = (r) => { const d = device(r.ua); return `${d.os}|${d.browser}|${r.city || r.region || r.country || '?'}|${r.asn || ''}|${r.ua || ''}`; };
  const byDay = new Map(), byOs = new Map(), byBrowser = new Map(), byPlace = new Map(), byCountry = new Map(), byEndpoint = new Map(), byOrigin = new Map(), byStatus = new Map(), byKind = new Map();
  const gameReq = new Map(), gameDevs = new Map(), devicesByDay = new Map(), devOs = new Map();
  const hours = new Map(), byProvince = new Map(), peopleDevs = new Set(); let peopleRequests = 0;
  const hourKey = (ts) => { const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(ts)).map((x) => [x.type, x.value])); return `${p.year}-${p.month}-${p.day}T${p.hour}`; };
  const wall = [], cpu = [];
  const lastSeen = new Map(); let sessions = 0; const sessionMinutes = [];
  const sessStart = new Map();
  for (const r of rows) {
    const d = device(r.ua), k = devKey(r), day = dayKey(r.ts);
    inc(byDay, day); inc(byKind, d.kind);
    inc(byOs, d.os); inc(byBrowser, `${d.os} · ${d.browser}`);
    inc(byPlace, [r.city, r.region, r.country].filter(Boolean).join(', ') || 'unknown'); inc(byCountry, r.country || 'unknown');
    inc(byEndpoint, endpointOf(r.url)); inc(byOrigin, originOf(r.origin)); inc(byStatus, r.status ? String(r.status) : (r.outcome || 'unknown'));
    if (r.wallMs) wall.push(r.wallMs); if (r.cpuMs) cpu.push(r.cpuMs);
    if (!devicesByDay.has(day)) devicesByDay.set(day, new Set()); devicesByDay.get(day).add(k);
    devOs.set(k, d.os);
    if (d.kind === 'person') {
      peopleRequests++; peopleDevs.add(k);
      const hk = hourKey(r.ts);
      if (!hours.has(hk)) hours.set(hk, { requests: 0, devices: new Set() });
      hours.get(hk).requests++; hours.get(hk).devices.add(k);
      inc(byProvince, [r.region, r.country].filter(Boolean).join(', ') || 'unknown');
      // games: people only (not checks from the Claude app or test browsers)
      for (const g of gamesAsked(r.url)) { inc(gameReq, g); if (!gameDevs.has(g)) gameDevs.set(g, new Set()); gameDevs.get(g).add(k); }
    }
    const prev = lastSeen.get(k);
    if (!prev || r.ts - prev > SESSION_GAP_MS) { if (prev) sessionMinutes.push((prev - sessStart.get(k)) / 60000); sessions++; sessStart.set(k, r.ts); }
    lastSeen.set(k, r.ts);
  }
  for (const [k, t] of lastSeen) sessionMinutes.push((t - sessStart.get(k)) / 60000);
  const top = (m, n = 15) => [...m].sort((a, b) => b[1] - a[1]).slice(0, n);
  const devicesByOs = new Map(); for (const os of devOs.values()) inc(devicesByOs, os);
  return {
    peopleRequests, peopleDevices: peopleDevs.size,
    hours: [...hours].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([hour, v]) => ({ hour, requests: v.requests, devices: v.devices.size })),
    provinces: top(byProvince, 12),
    from: rows[0]?.ts ? new Date(rows[0].ts).toISOString() : null,
    to: rows.at(-1)?.ts ? new Date(rows.at(-1).ts).toISOString() : null,
    requests: rows.length,
    devices: devOs.size,
    sessions,
    sessionMinutes: { median: pct(sessionMinutes, 0.5), longest: sessionMinutes.length ? Math.max(...sessionMinutes) : null },
    byDay: [...byDay].map(([day, n]) => ({ day, requests: n, devices: devicesByDay.get(day).size })),
    kinds: Object.fromEntries(byKind),
    devicesByOs: top(devicesByOs), requestsByOs: top(byOs), browsers: top(byBrowser),
    countries: top(byCountry), places: top(byPlace, 20),
    games: top(gameReq, 25).map(([g, n]) => ({ game: g, name: names.get(g) || null, requests: n, devices: gameDevs.get(g).size })),
    endpoints: top(byEndpoint), origins: top(byOrigin), statuses: top(byStatus),
    wallMs: { p50: pct(wall, 0.5), p95: pct(wall, 0.95), max: wall.length ? Math.max(...wall) : null },
    cpuMs: { p50: pct(cpu, 0.5), p95: pct(cpu, 0.95) },
  };
}

// ---------- printing ----------
export function report(s, hourly, days) {
  const L = [];
  const bar = (n, max) => '█'.repeat(Math.max(n ? 1 : 0, Math.round((n / Math.max(max, 1)) * 30)));
  const table = (title, rows, fmt = (k, v) => `${String(v).padStart(6)}  ${k}`) => { if (!rows.length) return; L.push('', title); for (const [k, v] of rows) L.push(`  ${fmt(k, v)}`); };
  L.push(`Ringette Today live-score helper · what the logs say · Ottawa time`);
  if (!s.requests) L.push('', `  No helper requests in the logs for the last ${days} day(s). (Cloudflare keeps these logs for a few days only.)`);
  else {
    L.push(`  ${new Date(s.from).toLocaleString('en-CA', { timeZone: TZ })} → ${new Date(s.to).toLocaleString('en-CA', { timeZone: TZ })}`);
    L.push('', `  ${s.requests} requests · about ${s.devices} device(s) · ${s.sessions} session(s) (a session ends after 15 min without requests)`);
    if (s.sessionMinutes.median != null) L.push(`  Typical session: ${Math.round(s.sessionMinutes.median)} min of the app open with a game on · longest ${Math.round(s.sessionMinutes.longest)} min`);
    const kinds = Object.entries(s.kinds).filter(([k]) => k !== 'person');
    if (kinds.length) L.push(`  Not people: ${kinds.map(([k, n]) => `${n} from ${k === 'claude' ? "the Claude app's browser (checks and testing)" : k === 'test' ? 'test browsers' : k === 'bot' ? 'bots' : k === 'script' ? 'scripts' : k}`).join(', ')}`);
    const maxDay = Math.max(...s.byDay.map((d) => d.requests));
    L.push('', 'By day');
    for (const d of s.byDay) L.push(`  ${d.day.padEnd(16)} ${String(d.requests).padStart(5)} requests  ~${d.devices} device(s)  ${bar(d.requests, maxDay)}`);
    table('Devices (estimated, by type)', s.devicesByOs);
    table('Requests by device · browser', s.browsers);
    table('Where (Cloudflare\'s location for the connection; mobile data can show a nearby city)', s.places);
    L.push('', 'Games people followed (most-asked first)');
    for (const g of s.games) L.push(`  ${String(g.requests).padStart(5)} req  ~${g.devices} dev  ${g.name || g.game}`);
    table('Where requests came from', s.origins);
    table('Endpoints', s.endpoints);
    table('Answers', s.statuses);
    if (s.wallMs.p50 != null) L.push('', `Response time: median ${s.wallMs.p50} ms · 95% under ${s.wallMs.p95} ms · slowest ${s.wallMs.max} ms${s.cpuMs.p50 != null ? ` · CPU median ${s.cpuMs.p50} ms` : ''}`);
  }
  if (hourly) {
    const byDay = new Map(); let req = 0, err = 0;
    for (const r of hourly) { const d = dayKey(Date.parse(r.dimensions.datetimeHour)); inc(byDay, d, r.sum.requests || 0); req += r.sum.requests || 0; err += r.sum.errors || 0; }
    L.push('', `Last 7 days, all requests (Cloudflare analytics): ${req} requests, ${err} error(s)`);
    const max = Math.max(...byDay.values(), 1);
    for (const [d, n] of byDay) L.push(`  ${d.padEnd(16)} ${String(n).padStart(5)}  ${bar(n, max)}`);
  }
  L.push('', 'Device and session counts are estimates from device type, browser and city: two parents on the same kind of phone in the same city count as one. No IP addresses are read or shown.');
  return L.join('\n');
}

// ---------- command line ----------
async function main(argv) {
  const opt = (name, fallback) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : fallback; };
  const days = Math.min(7, Math.max(0.05, Number(opt('--days', 7)) || 7));
  const { account, token } = await settings();
  if (!account || !token) {
    throw Object.assign(new Error('missing settings'), { userMessage: `Missing your Cloudflare ${!account ? 'account ID' : 'API token'} (CF_ACCOUNT_ID, CF_API_TOKEN), in the environment or worker/.stats.env. Run it with: CF_API_TOKEN=$(security find-generic-password -s cf-ringette-stats -w) node scripts/helper-insights.mjs` });
  }
  const now = Date.now();
  let events;
  const queryLog = [];
  try {
    events = await fetchEvents({ account, token, from: now - days * 86400000, to: now, log: queryLog });
  } catch (err) {
    if (err.status === 403 || err.status === 401 || /auth|permission/i.test(err.message)) {
      err.userMessage = `Cloudflare refused to show the logs: ${err.message}${err.status ? ` (HTTP ${err.status})` : ''}\n\nThe token needs one more permission: dash.cloudflare.com → My Profile → API Tokens → your token → Edit → add\n  Account › Workers Observability › Edit   (Cloudflare requires Edit to run log queries)\nthen run this again.`;
    } else err.userMessage = `Couldn't read the logs: ${err.message}${err.status ? ` (HTTP ${err.status})` : ''}`;
    throw err;
  }
  const dir = new URL('stats/', ROOT);
  await mkdir(dir, { recursive: true });
  const saved = [];
  const save = async (name, text) => { await writeFile(new URL(name, dir), text); saved.push(`stats/${name}`); };
  await save('helper-insights-queries.txt', `${new Date().toISOString()} · ${queryLog.length} log queries, ${events.length} entries\n${queryLog.join('\n')}\n`);
  if (argv.includes('--sample')) {
    const e = events.find((x) => parseEvent(x).isInvocation) || events[0];
    const text = e ? JSON.stringify(redact(e), null, 2) : 'No log entries in that time.';
    console.log(text);
    await save('helper-insights-sample.json', `${text}\n`);
    console.error(`\nSaved to ${saved.join(', ')}`);
    return;
  }
  let hourly = null;
  try { hourly = await fetchHourly({ account, token, days: 7 }); } catch { /* the token may not have Account Analytics; the logs part still works */ }
  const s = summarize(events, await gameNames(ROOT, { history: true }));
  const text = report(s, hourly, days);
  const json = JSON.stringify({ ...s, hourly, ranAt: new Date().toISOString(), days }, null, 2);
  console.log(argv.includes('--json') ? json : text);
  const today = new Date().toLocaleDateString('en-CA', { timeZone: TZ });
  await save('helper-insights.txt', `${text}\n`);
  await save('helper-insights.json', `${json}\n`);
  await save(`helper-insights-${today}.txt`, `${text}\n`);
  await save('helper-insights.html', htmlReport(s, hourly, { tz: TZ }));
  console.error(`\nSaved to ${saved.join(', ')}`);
}

// Problems are saved too (stats/helper-insights-error.txt), never with the token.
async function saveError(text) {
  try {
    const dir = new URL('stats/', ROOT);
    await mkdir(dir, { recursive: true });
    await writeFile(new URL('helper-insights-error.txt', dir), `${new Date().toISOString()}\n${text}\n`);
    console.error('\nSaved to stats/helper-insights-error.txt');
  } catch { /* nothing more to do */ }
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  main(process.argv.slice(2)).catch(async (err) => {
    const text = err.userMessage || `Something went wrong: ${err.message || err}${err.status ? ` (HTTP ${err.status})` : ''}`;
    console.error(text);
    await saveError(text);
    process.exit(1);
  });
}
