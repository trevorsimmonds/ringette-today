// Downloads NCRRL clubs' practice schedules and saves them as practices.json.
//
// Each club runs its own RAMP site with one calendar file (.ics) for the whole
// club: practices, club events and exhibition games. Only practices are kept
// (club and team events can hold private details, like a party at someone's
// home). Each practice is matched to its NCRRL team (ramp.json) by division
// and coach, as club sites name teams their own way. Practices that aren't an
// NCRRL team's (FUN1, goalie groups, NextGen…) are kept without a team: they
// still say who's on the ice before and after a game.
//
//   node scripts/fetch-practices.mjs                      # download, write practices.json
//   node scripts/fetch-practices.mjs --from test/practices --today 2026-12-06 --out /tmp/p.json
//                                                         # read saved samples instead
// Exit code 2 = finished, but a club's calendar couldn't be read (see PROBLEM lines).
// Needs Node 18+ (built-in fetch). No packages.
import { readFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { decodeEntities } from './ramp-pages.mjs';

const HEADERS = { 'User-Agent': 'RingetteToday schedule reader (github.com/trevorsimmonds/ringette-today)' };
const PAUSE_MS = 1000;
const RETRY_WAITS = [10000, 30000];
const BACK_DAYS = 1;      // keep practices from yesterday…
const AHEAD_DAYS = 42;    // …to six weeks ahead
const DEFAULT_OUT = new URL('../practices.json', import.meta.url);
const RAMP = new URL('../ramp.json', import.meta.url);

// NCRRL clubs with a RAMP site. aid = the club's site ID (in its calendar's
// address); sid = this season's ID, used only if the home page doesn't show it
// (it changes every September). team = how the club's NCRRL teams are named;
// prefix = how the club's own calendar starts a team name (when it does).
// lerq = the club's name in LERQ, where its U16AA team plays (not in NCRRL).
// Clarence Rockland lists practices only as a table on each team's page: not read yet.
export const CLUBS = [
  { key: 'wora', name: 'West Ottawa', site: 'https://www.westottawaringette.com', aid: 2680, sid: 14446,
    team: /^West Ottawa( Wild)?\b/i, prefix: /^West Ottawa\s*-\s*/i, lerq: 'West Ottawa' },
  { key: 'nepean', name: 'Nepean', site: 'https://www.nepeanringette.ca', aid: 3203, sid: 13916,
    team: /^Nepean Ravens\b/i, prefix: /^Nepean Ravens\s*-?\s*/i, lerq: 'Nepean' },
  { key: 'ice', name: 'Ottawa Ice', site: 'https://www.ottawaringette.on.ca', aid: 484, sid: 14350,
    team: /^Ottawa Ice\b/i, prefix: /^Ottawa Ice\s*-\s*/i, lerq: 'Ottawa' },
  { key: 'gcra', name: 'GCRA', site: 'https://www.gcra-ringette.com', aid: 2798, sid: 13926,
    team: /^Gloucester Cumberland Devils\b/i, prefix: /^Gloucester Cumberland Devils\s*-\s*/i, lerq: 'GCRA' },
  { key: 'mdra', name: 'Metcalfe', site: 'https://mdra.ca', aid: 2758, sid: 14346,
    team: /^Metcalfe Hornets\b/i, prefix: /^Metcalfe Hornets\s*-?\s*/i },
  { key: 'arnprior', name: 'Arnprior', site: 'https://www.arnpriorringette.ca', aid: 3002, sid: 14468,
    team: /^Arnprior Devils\b/i, prefix: /^Arnprior Devils\s*-?\s*/i },
  { key: 'kingston', name: 'Kingston', site: 'https://www.kingstonringette.com', aid: 3216, sid: 14744,
    team: /^Kingston Panthers\b/i, prefix: /^Kingston Panthers\s*-\s*/i },
  { key: 'uov', name: 'Upper Ottawa Valley', site: 'https://www.uovringette.ca', aid: 2148, sid: 14111,
    team: /^Upper Ottawa Valley\b/i, prefix: /^Upper Ottawa Valley\s*-\s*/i },
  { key: 'gatineau', name: 'Gatineau', site: 'https://ringuettegatineau.ca', aid: 4192, sid: 14126,
    team: /^Gatineau\b/i, prefix: /^Gatineau\s*-?\s*/i },
];

const onGitHub = !!process.env.GITHUB_ACTIONS;
const oneLine = (m) => String(m).replace(/\s+/g, ' ');
const warn = (m) => console.log(onGitHub ? `::warning::${oneLine(m)}` : `WARNING: ${m}`);
const fail = (m) => console.log(onGitHub ? `::error::${oneLine(m)}` : `PROBLEM: ${m}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function get(url, expect) {
  let last = '';
  for (let attempt = 0; attempt <= RETRY_WAITS.length; attempt++) {
    if (attempt) { console.log(`  retrying in ${RETRY_WAITS[attempt - 1] / 1000}s (${last})`); await sleep(RETRY_WAITS[attempt - 1]); }
    try {
      const res = await fetch(url, { headers: HEADERS });
      const body = await res.text();
      if (!res.ok) { last = `HTTP ${res.status}`; continue; }
      if (expect && !expect.test(body)) { last = 'unexpected page'; continue; }
      return body;
    } catch (err) { last = err.message; }
  }
  throw new Error(`${url}: ${last}`);
}

// ---------- the calendar ----------
const unescapeIcs = (s) => decodeEntities(String(s || '').replace(/\\n/gi, '\n').replace(/\\,/g, ',').replace(/\\;/g, ';').replace(/\\\\/g, '\\'));
const wall = (v) => { const m = /(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)/.exec(v || ''); return m ? `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}` : null; };

// Practices only: { uid, start, end, summary, description, location }. Times
// are the rink's clock time. Cancelled ones are left out.
export function parsePractices(text) {
  const lines = String(text).replace(/\r\n[ \t]/g, '').replace(/\n[ \t]/g, '').split(/\r?\n/);
  const out = [];
  let ev = null;
  for (const line of lines) {
    if (line === 'BEGIN:VEVENT') { ev = {}; continue; }
    if (line === 'END:VEVENT') {
      if (ev && /^practice-\d+$/.test(ev.UID || '') && !/cancel/i.test(ev.STATUS || '') && !/^\[CANCELLED\]/i.test(ev.SUMMARY || '')) {
        const start = wall(ev.DTSTART), end = wall(ev.DTEND);
        if (start) out.push({ uid: ev.UID, start, end, summary: unescapeIcs(ev.SUMMARY), description: unescapeIcs(ev.DESCRIPTION), location: unescapeIcs(ev.LOCATION) });
      }
      ev = null; continue;
    }
    if (!ev) continue;
    const m = /^([A-Z-]+)(?:;[^:]*)?:(.*)$/.exec(line);
    if (m && !(m[1] in ev)) ev[m[1]] = m[2];
  }
  return out;
}

// ---------- names ----------
const plain = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[’‘]/g, "'").toLowerCase();
const letters = (s) => plain(s).replace(/[^a-z]/g, '');
// "U14 B2" → U14B, "U10" → FUN3 (Quebec's name for it), "FUN 3" → FUN3.
const DIV = /\b(?:U\s?(\d{1,2})\s?(AA|A|B|C)?\d?|FUN\s?(\d))(?![a-z0-9/])/i;
function divisionOf(s) {
  const m = DIV.exec(s);
  if (!m) return null;
  if (m[3]) return { div: `FUN${m[3]}`, at: m.index, len: m[0].length };
  if (m[1] === '10') return { div: 'FUN3', at: m.index, len: m[0].length };
  return { div: `U${m[1]}${(m[2] || '').toUpperCase()}`, age: +m[1], at: m.index, len: m[0].length };
}
// The coach part of a name, without stage words and brackets: "FUN3 - Stage 1 (Thompson)" → "Thompson".
const coachText = (s) => String(s || '').replace(/\(?\s*stage\s*\d\s*\)?/gi, ' ').replace(/[()]/g, ' ').replace(/^[\s\-–:]+|[\s\-–:]+$/g, '').replace(/\s+/g, ' ').trim();

// NCRRL teams from ramp.json: [{ id, name, div, coach }]
export function leagueTeams(ramp) {
  const seen = new Map();
  for (const g of (ramp && ramp.leagues && ramp.leagues.ncrrl && ramp.leagues.ncrrl.games) || []) {
    for (const [name, id] of [[g.HomeTeamName, g.homeTID], [g.AwayTeamName, g.awayTID]]) {
      if (!id || !name || seen.has(String(id))) continue;
      const d = divisionOf(name);
      if (!d) continue;
      const dash = name.indexOf(' - ');
      seen.set(String(id), { id: String(id), name: String(name).trim(), div: d.div, coach: dash >= 0 ? coachText(name.slice(dash + 3)) : '' });
    }
  }
  return [...seen.values()];
}

// Same coach? "Prud'homme" = "PrudHomme", "V. Villeneuve" = "Villeneuve" but
// not "Annick Villeneuve", "A. Villeneuve" = "Annick Villeneuve".
// 0 = no; 3 = same letters; 2 = same last name and first initial; 1 = same
// last name, one side without a first name.
function sameCoach(a, b) {
  if (!a || !b) return 0;
  if (letters(a) === letters(b)) return 3;
  const ta = plain(a).split(/[^a-z']+/).filter(Boolean), tb = plain(b).split(/[^a-z']+/).filter(Boolean);
  if (!ta.length || !tb.length || ta[ta.length - 1].replace(/'/g, '') !== tb[tb.length - 1].replace(/'/g, '')) return 0;
  const fa = ta.length > 1 ? ta[0] : '', fb = tb.length > 1 ? tb[0] : '';
  if (!fa || !fb) return 1;
  return fa[0] === fb[0] ? 2 : 0;
}
function editDistance(a, b) {
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length];
}
const slug = (s) => plain(s).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

// One club's name for a team ("West Ottawa - U14AA - Gorham", "U14AA",
// "U14 B2 - Fortin") → its NCRRL team, or null.
export function matchTeam(label, club, teams) {
  let rest = String(label).replace(club.prefix, '').trim();
  const d = divisionOf(rest);
  if (!d) return null;
  if (rest.slice(0, d.at).replace(/[\s\-–]/g, '')) return null;  // "NextGen U14AA", "Goalie Clinic (U14-U19)": not the team
  const coach = coachText(rest.slice(d.at + d.len));
  const mine = teams.filter((t) => club.team.test(t.name));
  const pick = (list) => {
    if (coach) {
      const best = Math.max(0, ...list.map((t) => sameCoach(coach, t.coach)));
      const byCoach = best ? list.filter((t) => sameCoach(coach, t.coach) === best) : [];
      if (byCoach.length === 1) return byCoach[0];
      if (byCoach.length > 1) return null;
      const noCoach = list.filter((t) => !t.coach);
      return list.length === 1 && noCoach.length === 1 ? noCoach[0] : null;  // "Metcalfe Hornets U14B" has no coach in NCRRL
    }
    return list.length === 1 ? list[0] : null;
  };
  const sameDiv = mine.filter((t) => t.div === d.div);
  const exact = pick(sameDiv);
  if (exact) return exact;
  // A typo in one of the two ("Lantigene" / "Lanteigne"): one letter-close coach in the division.
  if (coach && letters(coach).length >= 6) {
    const close = sameDiv.filter((t) => t.coach && editDistance(letters(coach), letters(t.coach)) <= 2);
    if (close.length === 1) return close[0];
  }
  // Same age, another level, same coach ("U14 B1 - Proulx" plays NCRRL U14A - Proulx).
  if (coach && d.age) {
    const sameAge = mine.filter((t) => (divisionOf(t.name) || {}).age === d.age && sameCoach(coach, t.coach) >= 2);
    if (sameAge.length === 1) return sameAge[0];
  }
  // U16AA plays in LERQ, where the club's team is followed by club name.
  if (d.div === 'U16AA' && club.lerq) return { id: `lerq104:${slug(club.lerq)}`, name: `${club.lerq} (LERQ U16 AA)` };
  return null;
}

// Only notes about the ice ("Full ice", "Shared with U12A - Mackey", "demi-glace").
// Anything with a street address is dropped.
const ICE_NOTE = /\b(full|half|1\/3|shared?|partag|demi)\b|demi-glace|pleine glace/i;
const STREET = /\d+\s+[^\n]{0,40}\b(rd|road|st|street|ave|avenue|dr|drive|cres|crescent|blvd|boul|promenade|way|pl|place|walk|lane|ln|court|ct)\b/i;
export function iceNote(desc) {
  const s = String(desc || '').replace(/\s+/g, ' ').trim();
  if (!s || !ICE_NOTE.test(s) || STREET.test(s) || /@|\d{3}[-.\s]\d{3}[-.\s]\d{4}/.test(s)) return '';
  return s.length > 90 ? `${s.slice(0, 87)}…` : s;
}
const STREET_TAIL = /\s+\d+\s+[^,]*\b(rd|road|st|street|ave|avenue|dr|drive|cres|crescent|blvd|boul|promenade|way|pl|place|walk|lane|ln|court|ct)\b\.?.*$/i;
const OFF_ICE = /hors glace|dry ?land|off[- ]ice|\bgym\b|fitness|\bschool\b|[ée]cole|between the bumpers|athletik/i;
// The rink: the location up to its first comma, without a street number and street.
// A location that is only a street address (someone's home?) isn't shown.
const ADDRESS_ONLY = /^\d+[a-z]?\s/i;
const rinkName = (loc) => {
  const first = String(loc || '').split(',')[0].trim();
  if (ADDRESS_ONLY.test(first)) return 'Location on the club’s site';
  return first.replace(STREET_TAIL, '').replace(/\s+/g, ' ').trim() || 'TBD';
};

export function clubPractices(icsText, club, teams, { from, to } = {}) {
  const out = [];
  const unmatched = new Map();
  for (const p of parsePractices(icsText)) {
    if (from && p.start < from) continue;
    if (to && p.start > to) continue;
    const labels = p.summary.replace(/\s+Practice\s*$/i, '').split(/\s+\/\s+/).map((s) => s.replace(/\s+/g, ' ').trim()).filter(Boolean);
    const who = labels.map((l) => {
      const t = matchTeam(l, club, teams);
      if (!t) unmatched.set(l, (unmatched.get(l) || 0) + 1);
      return t ? { id: t.id, name: t.name } : { id: null, name: club.team.test(l) || club.prefix.test(l) ? l : `${club.name} ${l}` };
    });
    const offIce = OFF_ICE.test(`${p.location} ${p.description}`) || ADDRESS_ONLY.test(String(p.location || '').trim());
    out.push({
      id: `${club.key}:${p.uid.replace(/^practice-/, '')}`,
      start: p.start, end: p.end,
      arena: rinkName(p.location),
      teams: who,
      note: iceNote(p.description),
      ...(offIce ? { offIce: true } : {}),
    });
  }
  return { practices: out, unmatched: [...unmatched.entries()].sort((a, b) => b[1] - a[1]).map(([l]) => l) };
}

// This season's ID, from the club's home page links (/team/<season>/0/…).
export function seasonFromHome(html) {
  const cnt = new Map();
  for (const m of String(html).matchAll(/\/team\/(\d+)\/0\/\d+\/\d+/g)) cnt.set(m[1], (cnt.get(m[1]) || 0) + 1);
  let best = null;
  for (const [sid, n] of cnt) if (!best || n > best[1]) best = [sid, n];
  return best ? +best[0] : null;
}

const ottawaDate = (d) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Toronto', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);

async function main() {
  const args = process.argv.slice(2);
  const opt = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : null; };
  const from = opt('--from');
  const OUT = opt('--out') ? pathToFileURL(resolve(opt('--out'))) : DEFAULT_OUT;
  const today = opt('--today') || ottawaDate(new Date());
  const day = (n) => ottawaDate(new Date(Date.parse(`${today}T12:00:00Z`) + n * 86400000));
  const win = { from: `${day(-BACK_DAYS)}T00:00`, to: `${day(AHEAD_DAYS)}T23:59` };

  const ramp = JSON.parse(await readFile(opt('--ramp') ? resolve(opt('--ramp')) : RAMP, 'utf8'));
  const teams = leagueTeams(ramp);
  if (!teams.length) throw new Error('ramp.json has no NCRRL teams to match practices to');
  let prev = null;
  try { prev = JSON.parse(await readFile(OUT, 'utf8')); } catch {}

  const problems = [];
  const clubs = [];
  const practices = [];
  for (const club of CLUBS) {
    let text, sid = club.sid;
    try {
      if (from) text = await readFile(resolve(from, `${club.key}.ics`), 'utf8');
      else {
        try { sid = seasonFromHome(await get(`${club.site}/`)) || club.sid; } catch (e) { warn(`${club.name}: home page not read (${e.message}); using season ${club.sid}`); }
        await sleep(PAUSE_MS);
        const cal = (s) => get(`${club.site}/calendar/master-schedule/${club.aid}.ics?SID=${s}&CATID=0&DID=0&TZ=America%2FToronto`, /BEGIN:VCALENDAR/);
        text = await cal(sid);
        await sleep(PAUSE_MS);
        // The home page can link to an old season's team; then use the configured one.
        if (sid !== club.sid && !/UID:practice-/.test(text)) { warn(`${club.name}: no practices for season ${sid}; trying ${club.sid}`); sid = club.sid; text = await cal(sid); await sleep(PAUSE_MS); }
      }
    } catch (e) {
      const kept = prev && (prev.practices || []).filter((p) => p.id.startsWith(`${club.key}:`) && p.start >= win.from);
      const was = prev && (prev.clubs || []).find((c) => c.key === club.key);
      // A site that's down for a few hours is only a warning; after a day
      // without a good read the runs fail, so GitHub emails you.
      const msg = `${club.name}: calendar not read (${e.message})${kept && kept.length ? `; kept the last ${kept.length} practices` : ''}`;
      const lastGood = was && was.lastGood ? Date.parse(was.lastGood) : 0;
      if (Date.now() - lastGood > 24 * 3600000) problems.push(msg); else warn(msg);
      if (kept) practices.push(...kept);
      clubs.push({ key: club.key, name: club.name, site: club.site, ok: false, error: e.message, practices: kept ? kept.length : 0, lastGood: was ? was.lastGood || null : null });
      continue;
    }
    const { practices: list, unmatched } = clubPractices(text, club, teams, win);
    practices.push(...list);
    const matched = list.filter((p) => p.teams.some((t) => t.id)).length;
    // The club's NCRRL teams with no practice in the next two weeks: either the
    // team doesn't post them, or its name didn't match (the Thursday check lists these).
    const soon = `${day(14)}T23:59`;
    const have = new Set(list.filter((p) => p.start >= `${today}T00:00` && p.start <= soon).flatMap((p) => p.teams.map((t) => t.id)));
    const without = teams.filter((t) => club.team.test(t.name) && !have.has(t.id)).map((t) => t.name).sort();
    console.log(`${club.name}: ${list.length} practices (${matched} with an NCRRL team), season ${sid}${without.length ? `; ${without.length} NCRRL team(s) with none in the next 14 days` : ''}`);
    if (!list.length) warn(`${club.name}: no practices in the next ${AHEAD_DAYS} days`);
    clubs.push({ key: club.key, name: club.name, site: club.site, ok: true, sid, practices: list.length, matched, unmatched: unmatched.slice(0, 15), teamsWithout: without, lastGood: new Date().toISOString() });
  }
  practices.sort((a, b) => a.start.localeCompare(b.start) || a.arena.localeCompare(b.arena) || a.id.localeCompare(b.id));
  const out = { source: 'NCRRL club calendars (RAMP)', ranAt: new Date().toISOString(), today, clubs, practices };
  // updatedAt changes only when the practices do, so a run that finds nothing new commits nothing.
  const same = prev && JSON.stringify(prev.practices) === JSON.stringify(practices) && JSON.stringify((prev.clubs || []).map(({ lastGood, ...c }) => c)) === JSON.stringify(clubs.map(({ lastGood, ...c }) => c));
  if (same) { console.log('No practice changes.'); }
  else {
    out.updatedAt = new Date().toISOString();
    delete out.ranAt;
    await writeFile(OUT, JSON.stringify(out) + '\n');
    console.log(`Wrote ${practices.length} practices to ${OUT.pathname}`);
  }
  if (problems.length) { for (const p of problems) fail(p); process.exitCode = 2; }
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  main().catch((err) => { fail(`The practices job stopped: ${err.message}`); process.exit(1); });
}
