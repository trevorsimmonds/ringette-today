// node test/helper-insights-check.mjs — scripts/helper-insights.mjs on made-up
// log entries shaped like Cloudflare's Workers Logs; nothing is downloaded.
import { summarize, parseEvent, device, gamesAsked, redact, fetchEvents, gameNames } from '../scripts/helper-insights.mjs';
let failed = 0;
const check = (ok, what) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failed++; };
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';
const IPHONE_PWA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148';
const ANDROID = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36';
const CLAUDE = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Claude/1.2.3 Chrome/130.0 Electron/33.0 Safari/537.36';
const ev = (t, url, ua, city, { origin = 'https://trevorsimmonds.github.io', ip = '203.0.113.7', asn = 577, wall = 300 } = {}) => ({
  timestamp: Date.parse(t),
  $metadata: { type: 'cf-worker-event', service: 'ringette-live', message: `GET ${url}` },
  $workers: { outcome: 'ok', wallTimeMs: wall, cpuTimeMs: 2, event: {
    request: { url, method: 'GET', headers: { 'user-agent': ua, origin, 'cf-connecting-ip': ip, 'x-forwarded-for': ip }, cf: { country: 'CA', region: 'Ontario', city, colo: 'YOW', asn, timezone: 'America/Toronto' } },
    response: { status: 200 } } },
});
const H = 'https://ringette-live.ringettetoday.workers.dev';
const events = [];
// iPhone A in Ottawa: Fredericton final, one request a minute for 20 minutes
for (let i = 0; i < 20; i++) events.push(ev(`2026-11-29T16:${String(15 + i).padStart(2, '0')}:00Z`, `${H}/games?g=fredericton:2129283`, IPHONE, 'Ottawa'));
// iPhone B (home-screen app) in Fredericton, same game, 10 minutes
for (let i = 0; i < 10; i++) events.push(ev(`2026-11-29T16:${String(20 + i).padStart(2, '0')}:30Z`, `${H}/games?g=fredericton:2129283`, IPHONE_PWA, 'Fredericton', { asn: 855, ip: '198.51.100.9' }));
// Android in Montreal: Pointe-Claire, two sessions (gap of an hour)
for (let i = 0; i < 5; i++) events.push(ev(`2026-11-28T17:0${i}:00Z`, `${H}/pt/23669?g=425116`, ANDROID, 'Montreal'));
for (let i = 0; i < 5; i++) events.push(ev(`2026-11-28T18:3${i}:00Z`, `${H}/pt/23669?g=425116`, ANDROID, 'Montreal'));
// Claude app browser (checks) and local testing
events.push(ev('2026-11-27T20:24:00Z', `${H}/pt/23669?g=425116`, CLAUDE, 'Moncton', { origin: null }));
events.push(ev('2026-11-27T20:25:00Z', `${H}/games?g=fredericton:2129109`, 'Mozilla/5.0 (X11; Linux x86_64) HeadlessChrome/131.0', 'Ottawa', { origin: 'http://localhost:8796' }));
// a custom console.log line from the same invocation, not a request
events.push({ timestamp: Date.parse('2026-11-29T16:16:00Z'), $metadata: { type: 'cf-worker-log', service: 'ringette-live', message: 'something' }, $workers: {} });

const names = new Map([['fredericton:2129283', '11/29 West Ottawa U14AA vs Shediac/Cap Pele U14 Tier 1 Xplosion · Fredericton'], ['pt:23669:425116', '11/27 GCRA vs WORA-Lachapelle · Ringuette Pointe-Claire']]);
const s = summarize(events, names);
check(s.requests === 42, `counts requests, not other log lines (${s.requests})`);
check(s.devices === 5, `about 5 devices: 2 iPhones, an Android, the Claude app, a test browser (${s.devices})`);
check(s.sessions === 6, `sessions: the Android's two count separately (${s.sessions})`);
check(s.kinds.claude === 1 && s.kinds.test === 1 && s.kinds.person === 40, 'Claude app and test browsers told apart from people');
const dev = Object.fromEntries(s.devicesByOs);
check(dev.iPhone === 2 && dev['Android phone'] === 1, 'devices by type: 2 iPhones, 1 Android phone');
check(s.browsers.some(([k]) => k === 'iPhone · Home-screen app or in-app browser') && s.browsers.some(([k]) => k === 'iPhone · Safari'), 'iPhone Safari and home-screen app told apart');
const fin = s.games.find((g) => g.game === 'fredericton:2129283');
check(fin && fin.requests === 30 && fin.devices === 2 && /West Ottawa/.test(fin.name), 'games: the Fredericton final, 30 requests from 2 devices, with its name');
check(s.places.some(([k, n]) => k === 'Fredericton, Ontario, CA' || k.startsWith('Fredericton')), 'places listed');
check(s.origins.some(([k]) => /live app/.test(k)) && s.origins.some(([k]) => /localhost/.test(k)) && s.origins.some(([k]) => /no origin/.test(k)), 'origins: live app, local testing, direct');
check(s.wallMs.p50 === 300, 'response times');
check(!JSON.stringify(s).includes('203.0.113') && !JSON.stringify(s).includes('198.51.100'), 'no IP addresses in the summary');
const red = JSON.stringify(redact(events[0]));
check(!red.includes('203.0.113') && red.includes('[removed]') && red.includes('user-agent'), '--sample removes IP addresses, keeps the rest');
check(JSON.stringify(gamesAsked(`${H}/games?g=ncrrl:1,ontario:2`)) === '["ncrrl:1","ontario:2"]' && gamesAsked(`${H}/game/gaara/5`)[0] === 'gaara:5' && gamesAsked(`${H}/`).length === 0, 'game keys from each kind of request');
check(device('Mozilla/5.0 (compatible; Googlebot/2.1)').kind === 'bot', 'bots recognized');
check(parseEvent({ timestamp: 1, $metadata: { type: 'cf-worker-event', message: `GET ${H}/games?g=ncrrl:1` } }).url === `${H}/games?g=ncrrl:1`, 'URL from the log message when the request isn\'t broken out');

// fetching: time range split when a piece hits the limit; filters to the helper
const calls = [];
const fakeFetch = async (url, init) => {
  const b = JSON.parse(init.body); calls.push(b);
  const inRange = events.filter((e) => e.timestamp >= b.timeframe.from && e.timestamp < b.timeframe.to);
  return new Response(JSON.stringify({ success: true, result: { events: { events: inRange.slice(0, b.limit) } } }), { status: 200 });
};
const got = await fetchEvents({ account: 'acc', token: 't', from: Date.parse('2026-11-27T00:00:00Z'), to: Date.parse('2026-11-30T00:00:00Z'), fetchFn: fakeFetch, limit: 20 });
check(got.length === events.length, `all entries fetched by splitting the time range (${got.length} of ${events.length}, ${calls.length} queries)`);
check(calls.every((b) => b.view === 'events' && b.parameters.filters[0].value === 'ringette-live' && b.dry === true), 'queries ask for this helper\'s events only, without saving queries');
const denied = async () => new Response(JSON.stringify({ success: false, errors: [{ message: 'Authentication error' }] }), { status: 403 });
let err; try { await fetchEvents({ account: 'a', token: 't', from: 0, to: 1, fetchFn: denied }); } catch (e) { err = e; }
check(err && err.status === 403, 'a token without the logs permission is reported, not hidden');

// the page
const { htmlReport } = await import('../scripts/helper-insights-html.mjs');
const page = htmlReport(s, [{ dimensions: { datetimeHour: '2026-11-29T16:00:00Z' }, sum: { requests: 30 } }]);
check(page.startsWith('<!doctype html>') && page.includes('Who\'s following the live scores') && !page.includes('203.0.113') && !/<script[^>]+src=/.test(page), 'the page: self-contained, no IP addresses, no outside scripts');
check(s.peopleDevices === 3 && s.peopleRequests === 40 && s.hours.length > 0 && s.provinces.length > 0, 'people-only figures for the page (Claude app and test browsers left out)');

// real game names from the app's data files
const real = await gameNames();
check(real.size > 1000 && [...real.values()].some((n) => /Fredericton|Early Bird/.test(n)), `game names from ramp.json and planitournoi.json (${real.size})`);
console.log(failed ? `${failed} check(s) failed` : 'All checks passed');
process.exit(failed ? 1 : 0);
