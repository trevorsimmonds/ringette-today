// The usage report as a page: stats/helper-insights.html, written by
// scripts/helper-insights.mjs on every run. One self-contained file (no
// downloads, no trackers), light and dark, with hover details and tables.

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function htmlReport(s, hourly, { ranAt = new Date(), tz = 'America/Toronto' } = {}) {
  // Daily totals from Cloudflare's analytics (all requests, 7 days).
  const daily = new Map();
  for (const r of hourly || []) {
    const d = new Date(r.dimensions.datetimeHour).toLocaleDateString('en-CA', { timeZone: tz, weekday: 'short', month: 'short', day: 'numeric' });
    daily.set(d, (daily.get(d) || 0) + (r.sum.requests || 0));
  }
  const notPeople = Object.entries(s.kinds || {}).filter(([k]) => k !== 'person').reduce((n, [, v]) => n + v, 0);
  const data = {
    s: { ...s, games: s.games.map((g) => ({ ...g })) },
    daily: [...daily],
    notPeople,
    ranAt: ranAt.toISOString(),
    tz,
  };
  const json = JSON.stringify(data).replace(/</g, '\\u003c');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Ringette Today · who's following the live scores</title>
<style>
  :root {
    color-scheme: light dark;
    --bg: #f4f6f9; --surface-1: #ffffff; --surface-2: #f0f3f7; --line: #e3e8ef;
    --text-primary: #191919; --text-secondary: #5f6670; --text-faint: #8a919b;
    --series-1: #257de0; --series-1-soft: #cce3fd; --accent: #0e3d7e;
    --good: #0a7d2c;
    --radius: 14px;
  }
  @media (prefers-color-scheme: dark) {
    :root { --bg: #111317; --surface-1: #191b20; --surface-2: #22252b; --line: #2c3038;
      --text-primary: #efefef; --text-secondary: #a3a9b2; --text-faint: #7b828c;
      --series-1: #338ced; --series-1-soft: #1757ac; --accent: #9dc8f7; --good: #3cc35a; }
  }
  * { box-sizing: border-box; }
  body { margin: 0; background: var(--bg); color: var(--text-primary);
    font: 15px/1.45 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; -webkit-font-smoothing: antialiased; }
  .wrap { max-width: 1080px; margin: 0 auto; padding: 28px 20px 48px; }
  header { display: flex; flex-wrap: wrap; align-items: end; justify-content: space-between; gap: 8px 24px; margin-bottom: 20px; }
  .eyebrow { font-size: 12px; font-weight: 600; letter-spacing: .08em; text-transform: uppercase; color: var(--series-1); }
  h1 { margin: 4px 0 2px; font-size: clamp(24px, 3.4vw, 32px); letter-spacing: -.01em; }
  .sub { color: var(--text-secondary); }
  .stamp { color: var(--text-faint); font-size: 13px; text-align: right; }
  .tiles { display: grid; grid-template-columns: repeat(auto-fit, minmax(160px, 1fr)); gap: 12px; margin-bottom: 14px; }
  .tile { background: var(--surface-1); border: 1px solid var(--line); border-radius: var(--radius); padding: 16px 18px; }
  .tile .num { font-size: 34px; font-weight: 700; letter-spacing: -.02em; line-height: 1.1; font-variant-numeric: tabular-nums; }
  .tile .lbl { color: var(--text-secondary); font-size: 13px; margin-top: 4px; }
  .tile .hint { color: var(--text-faint); font-size: 12px; margin-top: 6px; }
  .grid { display: grid; grid-template-columns: repeat(12, 1fr); gap: 14px; }
  .card { background: var(--surface-1); border: 1px solid var(--line); border-radius: var(--radius); padding: 18px 18px 14px; grid-column: span 12; min-width: 0; }
  .span-6 { grid-column: span 6; } .span-4 { grid-column: span 4; } .span-8 { grid-column: span 8; }
  @media (max-width: 820px) { .span-6, .span-4, .span-8 { grid-column: span 12; } }
  .card h2 { margin: 0 0 2px; font-size: 16px; }
  .card .note { color: var(--text-secondary); font-size: 13px; margin: 0 0 12px; }
  .timeline { position: relative; width: 100%; height: 200px; }
  .timeline svg { width: 100%; height: 100%; display: block; overflow: visible; }
  .axis text { fill: var(--text-faint); font-size: 11px; }
  .axis line { stroke: var(--line); }
  .bar { fill: var(--series-1); }
  .bar:hover, .bar.on { fill: var(--accent); }
  .hit { fill: transparent; cursor: default; }
  .rows { display: grid; gap: 8px; }
  .row { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 2px 12px; align-items: center; }
  .row .name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 14px; }
  .row .val { font-variant-numeric: tabular-nums; color: var(--text-secondary); font-size: 13px; text-align: right; }
  .row .track { grid-column: 1 / -1; height: 8px; background: var(--surface-2); border-radius: 4px; overflow: hidden; }
  .row .fill { height: 100%; background: var(--series-1); border-radius: 4px; min-width: 4px; }
  .game { display: grid; grid-template-columns: 84px minmax(0, 1fr) auto; gap: 2px 12px; align-items: center; padding: 8px 0; border-top: 1px solid var(--line); }
  .game:first-child { border-top: 0; }
  .game .when { color: var(--text-faint); font-size: 12px; font-variant-numeric: tabular-nums; }
  .game .teams { font-size: 14px; min-width: 0; }
  .game .teams b { font-weight: 600; }
  .game .where { color: var(--text-secondary); font-size: 12px; display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .game .count { text-align: right; font-variant-numeric: tabular-nums; }
  .game .count .big { font-size: 18px; font-weight: 700; }
  .game .count .small { color: var(--text-faint); font-size: 12px; display: block; }
  .pill { display: inline-block; padding: 2px 8px; border-radius: 999px; background: var(--surface-2); color: var(--text-secondary); font-size: 12px; margin: 0 6px 6px 0; }
  .ok { color: var(--good); font-weight: 600; }
  .kv { display: grid; grid-template-columns: auto 1fr; gap: 6px 14px; font-size: 14px; }
  .kv dt { color: var(--text-secondary); } .kv dd { margin: 0; font-variant-numeric: tabular-nums; }
  details { margin-top: 10px; } summary { cursor: pointer; color: var(--text-secondary); font-size: 13px; }
  table { border-collapse: collapse; width: 100%; font-size: 13px; margin-top: 8px; }
  th, td { text-align: left; padding: 4px 8px; border-bottom: 1px solid var(--line); }
  td.n, th.n { text-align: right; font-variant-numeric: tabular-nums; }
  .tip { position: fixed; pointer-events: none; z-index: 10; background: var(--surface-1); color: var(--text-primary); border: 1px solid var(--line);
    border-radius: 10px; padding: 8px 10px; font-size: 13px; box-shadow: 0 6px 20px rgba(0,0,0,.15); opacity: 0; transition: opacity .1s; max-width: 280px; }
  .tip.show { opacity: 1; } .tip b { display: block; margin-bottom: 2px; }
  footer { margin-top: 18px; color: var(--text-faint); font-size: 12px; line-height: 1.5; }
</style>
</head>
<body>
<div class="wrap">
  <header>
    <div>
      <div class="eyebrow">Ringette Today · live-score helper</div>
      <h1>Who's following the live scores</h1>
      <div class="sub" id="period"></div>
    </div>
    <div class="stamp" id="stamp"></div>
  </header>

  <section class="tiles" id="tiles" aria-label="Headline numbers"></section>

  <div class="grid">
    <section class="card">
      <h2>When people were watching</h2>
      <p class="note">Requests per hour from the app, Ottawa time. The app asks about once a minute while a followed game is on, so taller bars mean more phones open during games.</p>
      <div class="timeline" id="timeline" role="img" aria-label="Requests per hour"></div>
      <details><summary>Show as a table</summary><table id="hoursTable"></table></details>
    </section>

    <section class="card span-8">
      <h2>Games people followed</h2>
      <p class="note">Each game the app asked about, most-followed first. Phones are estimated.</p>
      <div id="games"></div>
    </section>

    <section class="card span-4">
      <h2>Phones and computers</h2>
      <p class="note">Estimated devices, by type.</p>
      <div class="rows" id="devices"></div>
      <h2 style="margin-top:18px">Browsers</h2>
      <p class="note">Requests, by device and browser.</p>
      <div class="rows" id="browsers"></div>
    </section>

    <section class="card span-6">
      <h2>Where</h2>
      <p class="note">By province, from Cloudflare's location for each connection.</p>
      <div class="rows" id="provinces"></div>
    </section>

    <section class="card span-6">
      <h2>Cities</h2>
      <p class="note">Mobile data often shows a nearby city rather than the real one.</p>
      <div class="rows" id="places"></div>
    </section>

    <section class="card span-6">
      <h2>Last 7 days</h2>
      <p class="note">All helper requests per day, from Cloudflare's analytics.</p>
      <div class="rows" id="daily"></div>
    </section>

    <section class="card span-6">
      <h2>Health</h2>
      <p class="note">How the helper answered.</p>
      <dl class="kv" id="health"></dl>
      <div id="pills" style="margin-top:12px"></div>
    </section>
  </div>

  <footer>
    Phone and session counts are estimates from device type, browser and city: two parents with the same kind of phone in the same city count as one, and a phone that switches between Wi-Fi and mobile data can count twice.
    No IP addresses are read or shown, and nothing here identifies anyone. Requests from the Claude app's browser and test browsers (checks and testing) are left out of the people figures.
    Made by scripts/helper-insights.mjs from Cloudflare's logs for the ringette-live helper; this page stays on your Mac.
  </footer>
</div>
<div class="tip" id="tip" role="tooltip"></div>
<script>
const DATA = ${json};
const s = DATA.s, TZ = DATA.tz;
const $ = (id) => document.getElementById(id);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (n) => Number(n || 0).toLocaleString('en-CA');
const when = (iso, o) => new Date(iso).toLocaleString('en-CA', { timeZone: TZ, ...o });

// Header
$('period').textContent = s.from ? \`\${when(s.from, { weekday: 'long', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' })} to \${when(s.to, { weekday: 'long', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' })}\` : 'No requests in the logs';
$('stamp').innerHTML = \`Updated \${esc(when(DATA.ranAt, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }))}<br>Cloudflare keeps these logs about 7 days\`;

// Tiles
const places = new Set((s.places || []).map(([p]) => p)).size;
const provinces = (s.provinces || []).filter(([p]) => /, CA$/.test(p)).length;
const abroad = (s.provinces || []).filter(([p]) => p !== 'unknown' && !/, CA$/.test(p)).reduce((n, [, v]) => n + v, 0);
const topGame = (s.games || [])[0];
const tiles = [
  [fmt(s.peopleDevices), 'phones and computers', 'estimated, people only'],
  [fmt(s.peopleRequests), 'live-score requests', DATA.notPeople ? \`plus \${fmt(DATA.notPeople)} from checks and testing\` : ''],
  [fmt((s.games || []).length), 'games followed', topGame ? \`most: \${esc((topGame.name || topGame.game).replace(/^\\S+\\s/, '').split(' · ')[0])}\` : ''],
  [fmt(provinces), provinces === 1 ? 'province' : 'provinces', \`\${fmt(places)} cities\${abroad ? \` · \${fmt(abroad)} request\${abroad === 1 ? '' : 's'} from abroad (likely bots)\` : ''}\`],
  [s.wallMs && s.wallMs.p50 != null ? \`\${(s.wallMs.p50 / 1000).toFixed(2)} s\` : '–', 'typical answer time', s.wallMs && s.wallMs.p95 != null ? \`95% under \${(s.wallMs.p95 / 1000).toFixed(2)} s\` : ''],
];
$('tiles').innerHTML = tiles.map(([n, l, h]) => \`<div class="tile"><div class="num">\${n}</div><div class="lbl">\${l}</div>\${h ? \`<div class="hint">\${h}</div>\` : ''}</div>\`).join('');

// Tooltip
const tip = $('tip');
function showTip(e, html) { tip.innerHTML = html; tip.classList.add('show'); const x = Math.min(e.clientX + 14, innerWidth - tip.offsetWidth - 8), y = Math.max(8, e.clientY - tip.offsetHeight - 12); tip.style.left = x + 'px'; tip.style.top = y + 'px'; }
function hideTip() { tip.classList.remove('show'); }

// Timeline: every hour from the first to the last request, empty hours included.
(function timeline() {
  const el = $('timeline');
  const hrs = s.hours || [];
  if (!hrs.length) { el.textContent = 'No requests.'; return; }
  const parse = (h) => { const [d, hh] = h.split('T'); return { d, hh: +hh }; };
  const keyOf = (date, hh) => \`\${date}T\${String(hh).padStart(2, '0')}\`;
  const byKey = new Map(hrs.map((h) => [h.hour, h]));
  const first = parse(hrs[0].hour), last = parse(hrs[hrs.length - 1].hour);
  const series = [];
  let d = new Date(first.d + 'T12:00:00Z'), hh = 0;
  const end = new Date(last.d + 'T12:00:00Z');
  while (d <= end) {
    const ds = d.toISOString().slice(0, 10);
    for (hh = 0; hh < 24; hh++) { const k = keyOf(ds, hh); series.push(byKey.get(k) || { hour: k, requests: 0, devices: 0 }); }
    d = new Date(d.getTime() + 86400000);
  }
  const W = 1000, H = 200, padL = 34, padB = 26, padT = 8;
  const max = Math.max(...series.map((x) => x.requests), 1);
  const nice = max <= 5 ? 5 : max <= 10 ? 10 : Math.ceil(max / 10) * 10;
  const bw = (W - padL) / series.length;
  const y = (v) => padT + (H - padT - padB) * (1 - v / nice);
  let svg = \`<svg viewBox="0 0 \${W} \${H}" preserveAspectRatio="none" aria-hidden="true"><g class="axis">\`;
  for (const t of [0, nice / 2, nice]) svg += \`<line x1="\${padL}" x2="\${W}" y1="\${y(t)}" y2="\${y(t)}"/><text x="\${padL - 6}" y="\${y(t) + 4}" text-anchor="end">\${t}</text>\`;
  series.forEach((x, i) => { if (x.hour.endsWith('T00')) { const day = new Date(x.hour.slice(0, 10) + 'T12:00:00Z').toLocaleDateString('en-CA', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' }); svg += \`<line x1="\${padL + i * bw}" x2="\${padL + i * bw}" y1="\${padT}" y2="\${H - padB}"/><text x="\${padL + i * bw + 4}" y="\${H - 8}">\${day}</text>\`; } });
  svg += '</g><g>';
  series.forEach((x, i) => {
    const x0 = padL + i * bw + Math.min(1, bw * 0.15), w = Math.max(1, bw - Math.min(2, bw * 0.3));
    if (x.requests) { const top = y(x.requests), h = H - padB - top; svg += \`<path class="bar" data-i="\${i}" d="M\${x0},\${H - padB}V\${top + Math.min(2, h)}q0,-2 2,-2h\${Math.max(0, w - 4)}q2,0 2,2V\${H - padB}Z"/>\`; }
    svg += \`<rect class="hit" data-i="\${i}" x="\${padL + i * bw}" y="\${padT}" width="\${bw}" height="\${H - padT - padB}"/>\`;
  });
  svg += '</g></svg>';
  el.innerHTML = svg;
  const label = (x) => { const dt = new Date(x.hour.slice(0, 10) + 'T12:00:00Z'); const h = +x.hour.slice(11); return \`\${dt.toLocaleDateString('en-CA', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' })}, \${h % 12 || 12} \${h < 12 ? 'a.m.' : 'p.m.'}\`; };
  el.querySelectorAll('.hit').forEach((r) => {
    const x = series[+r.dataset.i];
    r.addEventListener('mousemove', (e) => { el.querySelectorAll('.bar.on').forEach((b) => b.classList.remove('on')); el.querySelector(\`.bar[data-i="\${r.dataset.i}"]\`)?.classList.add('on'); showTip(e, \`<b>\${label(x)}</b>\${x.requests ? \`\${fmt(x.requests)} request\${x.requests === 1 ? '' : 's'} · about \${fmt(x.devices)} phone\${x.devices === 1 ? '' : 's'}\` : 'No requests'}\`); });
    r.addEventListener('mouseleave', () => { hideTip(); el.querySelectorAll('.bar.on').forEach((b) => b.classList.remove('on')); });
  });
  $('hoursTable').innerHTML = '<tr><th>Hour</th><th class="n">Requests</th><th class="n">Phones (est.)</th></tr>' + hrs.map((x) => \`<tr><td>\${label(x)}</td><td class="n">\${fmt(x.requests)}</td><td class="n">\${fmt(x.devices)}</td></tr>\`).join('');
})();

// Bars
function bars(id, rows, unit = '') {
  const max = Math.max(...rows.map((r) => r[1]), 1);
  $(id).innerHTML = rows.length ? rows.map(([k, v]) => \`<div class="row" title="\${esc(k)}: \${fmt(v)}\${unit}"><span class="name">\${esc(k)}</span><span class="val">\${fmt(v)}\${unit}</span><div class="track"><div class="fill" style="width:\${(v / max) * 100}%"></div></div></div>\`).join('') : '<p class="note">Nothing yet.</p>';
}
const notTesting = ([k]) => !/Claude app|Test browser|Headless/.test(k);
bars('devices', (s.devicesByOs || []).filter(([k]) => !/^(macOS|Test browser|Script|Bot)$/.test(k) || false));
bars('browsers', (s.browsers || []).filter(notTesting).slice(0, 8));
bars('provinces', (s.provinces || []).map(([k, v]) => [k.replace(/, CA$/, ''), v]));
bars('places', (s.places || []).slice(0, 12).map(([k, v]) => [k.replace(/, CA$/, ''), v]));
bars('daily', DATA.daily);

// Games
(function games() {
  const g = s.games || [];
  if (!g.length) { $('games').innerHTML = '<p class="note">No games yet.</p>'; return; }
  $('games').innerHTML = g.slice(0, 14).map((x) => {
    const m = /^(\\d\\d\\/\\d\\d)\\s+(.*?)(?:\\s·\\s(.*))?$/.exec(x.name || '') || [];
    const date = m[1] ? new Date(\`2026-\${m[1].replace('/', '-')}T12:00:00Z\`).toLocaleDateString('en-CA', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' }) : '';
    const teams = (m[2] || x.game).split(' vs ');
    return \`<div class="game"><span class="when">\${esc(date)}</span><span class="teams"><b>\${esc(teams[0])}</b>\${teams[1] ? \` vs <b>\${esc(teams[1])}</b>\` : ''}<span class="where">\${esc(m[3] || (x.name ? '' : 'game ' + x.game))}</span></span><span class="count"><span class="big">\${fmt(x.devices)}</span><span class="small">phone\${x.devices === 1 ? '' : 's'} · \${fmt(x.requests)} req</span></span></div>\`;
  }).join('') + (g.length > 14 ? \`<details><summary>All \${g.length} games</summary><table><tr><th>Game</th><th class="n">Phones</th><th class="n">Requests</th></tr>\${g.map((x) => \`<tr><td>\${esc(x.name || x.game)}</td><td class="n">\${fmt(x.devices)}</td><td class="n">\${fmt(x.requests)}</td></tr>\`).join('')}</table></details>\` : '');
})();

// Health
(function health() {
  const st = Object.fromEntries(s.statuses || []);
  const total = Object.values(st).reduce((a, b) => a + b, 0);
  const okN = st['200'] || 0;
  const rows = [
    ['Answered', \`<span class="ok">\${fmt(okN)} of \${fmt(total)}</span>\${total - okN ? \` · others: \${Object.entries(st).filter(([k]) => k !== '200').map(([k, v]) => \`\${esc(k)} ×\${v}\`).join(', ')}\` : ''}\`],
    ['Typical answer', s.wallMs?.p50 != null ? \`\${fmt(s.wallMs.p50)} ms\` : '–'],
    ['95% under', s.wallMs?.p95 != null ? \`\${fmt(s.wallMs.p95)} ms\` : '–'],
    ['Slowest', s.wallMs?.max != null ? \`\${fmt(s.wallMs.max)} ms\` : '–'],
    ['Sessions', \`\${fmt(s.sessions)} · typical: \${s.sessionMinutes?.median == null ? '–' : s.sessionMinutes.median < 1 ? 'a quick check' : \`\${Math.round(s.sessionMinutes.median)} min\`}, longest \${s.sessionMinutes?.longest != null ? Math.round(s.sessionMinutes.longest) : '–'} min\`],
  ];
  $('health').innerHTML = rows.map(([k, v]) => \`<dt>\${k}</dt><dd>\${v}</dd>\`).join('');
  $('pills').innerHTML = (s.origins || []).map(([k, v]) => \`<span class="pill">\${esc(k)}: \${fmt(v)}</span>\`).join('') + (s.endpoints || []).map(([k, v]) => \`<span class="pill">\${esc(k)}: \${fmt(v)}</span>\`).join('');
})();
</script>
</body>
</html>
`;
}
