// Checks the practice reader (scripts/fetch-practices.mjs) against trimmed
// copies of real club calendars (test/practices/*.ics, Dec 2026) and the NCRRL
// teams of that time (test/practices/ncrrl-teams.json). Nothing is downloaded.
//   node test/practices-check.mjs
import { readFileSync } from 'node:fs';
import { CLUBS, clubPractices, leagueTeams, matchTeam, iceNote, seasonFromHome, parsePractices } from '../scripts/fetch-practices.mjs';

const dir = new URL('./practices/', import.meta.url);
const teams = leagueTeams(JSON.parse(readFileSync(new URL('ncrrl-teams.json', dir), 'utf8')));
const club = (k) => CLUBS.find((c) => c.key === k);
let bad = 0;
const check = (ok, what) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) bad++; };
const all = {};
for (const c of CLUBS) all[c.key] = clubPractices(readFileSync(new URL(`${c.key}.ics`, dir), 'utf8'), c, teams, { from: '2026-12-05T00:00', to: '2027-01-31T23:59' });
const find = (k, id) => all[k].practices.find((p) => p.id === `${k}:${id}`);
const ids = (p) => p ? p.teams.map((t) => t.id).join(',') : 'missing';

// Only practices; cancelled, games, club and team events left out.
check(Object.values(all).every((r) => r.practices.every((p) => /^[a-z]+:\d+$/.test(p.id))), 'every entry is a practice');
check(!find('wora', 1875340), 'cancelled practice left out');
check(!JSON.stringify(all).includes('Example Street') && !JSON.stringify(all).includes('Holiday'), 'team events (a party at a home address) left out');
check(!JSON.stringify(all).includes('Allie Figley') && !JSON.stringify(all).includes('SANTA'), 'club events left out');
check(parsePractices(readFileSync(new URL('wora.ics', dir), 'utf8')).length === 10, 'reader finds the 10 practices in the West Ottawa sample');

// Your teams
const g = find('wora', 1900801);
check(ids(g) === '401648' && g.start === '2026-12-10T19:15' && g.end === '2026-12-10T20:15', 'Gorham: Thu Dec 10 7:15–8:15 PM');
check(g && g.arena === 'Cardel Recreation Complex - Matt Bradley', 'rink name without the street address');
check(g && g.note === 'Shared with U12A - Mackey', 'shared-ice note kept');
check(ids(find('wora', 1900802)) === '409206', 'Lachapelle (U19B) matched');
// Club naming styles
check(ids(find('ice', 1784594)) === '398267', 'Ottawa Ice "U14AA" (no club name) → Ottawa Ice U14AA - McWaters');
check(ids(find('ice', 1876695)) === '398281', 'Ottawa Ice "U19A" (no coach) → U19A - Falconer');
check(find('ice', 1784500) && !find('ice', 1784500).teams[0].id, '"U12B/C" (two teams) not matched, still kept for the rink');
check(ids(find('mdra', 1884846)) === '409096', 'Metcalfe "FUN3 - Stage 1 (Thompson)" → FUN3 - Thompson');
check(ids(find('mdra', 1884849)) === '409166', 'Metcalfe "U14B (Beuman)" → U14B (no coach in NCRRL)');
check(ids(find('mdra', 1749564)) === '409210,409202', 'two teams on one practice ("A / B") → both');
check(ids(find('gcra', 1797021)) === '409094', 'GCRA "FUN3 Stage 1- Dryden" → FUN3 - Dryden');
check(ids(find('gcra', 1790950)) === '409165', 'GCRA "D&#39;Aoust" decoded and matched');
check(ids(find('uov', 1774321)) === '409123', 'UOV "FUN 3 (Stage 2) - ST. MICHAEL" → FUN3 - St. Michael');
check(ids(find('gatineau', 1807011)) === '409159,409163', 'Gatineau "U14 B1 - Proulx / U14 B2 - Fortin" → U14A - Proulx, U14B - Fortin');
check(ids(find('gatineau', 1794621)) === '414171,409137', 'Gatineau "U10 B - A. Villeneuve" → FUN3 - Annick Villeneuve');
check(ids(find('gatineau', 1794622)) === '409113,409112', 'Gatineau "U10 C1 - V. Villeneuve" → FUN3 - Villeneuve (not Annick)');
check(ids(find('gatineau', 1783534)) === ',409184', 'Gatineau "U16 B - Prud\'homme" → U16B - PrudHomme; U19 A (not NCRRL) unmatched');
check(ids(find('wora', 1900803)) === 'lerq104:west-ottawa', 'U16AA → the club\'s LERQ U16 AA team');
check(ids(find('nepean', 1750564)) === '', '"NextGen U12" is not a Nepean team');
check(matchTeam('Gloucester Cumberland Devils - FUN 3 Stage 2- Lantigene', club('gcra'), [{ id: '1', name: 'Gloucester Cumberland Devils FUN3 - Lanteigne', div: 'FUN3', coach: 'Lanteigne' }, { id: '2', name: 'Gloucester Cumberland Devils FUN3 - Juteau', div: 'FUN3', coach: 'Juteau' }])?.id === '1', 'one-letter typo in a coach name still matches');
// Off ice, notes, privacy
check(find('gcra', 1904898)?.offIce && find('gcra', 1904898).arena === 'École Élémentaire Sainte-Marie', 'dryland at a school: off ice, without the street address');
check(find('wora', 1900803)?.offIce && find('wora', 1900803).note === '', 'dryland note with an address dropped');
check(find('kingston', 1803758)?.note === '', 'notes not about the ice dropped');
check(find('kingston', 1762203)?.arena === 'CUPE 109 - INVISTA Centre', 'rink names with numbers kept ("CUPE 109 - INVISTA Centre")');
check(iceNote('Practice Shared: Ottawa Ice - U19B - Lannon, Ottawa Ice - U16C - Nelson').startsWith('Practice Shared'), 'Ottawa Ice "Practice Shared:" note kept');
check(iceNote('Pratique - demi-glace') === 'Pratique - demi-glace', 'French half-ice note kept');
check(iceNote('Shared with U12A - call 613-555-0101') === '', 'notes with a phone number dropped');
check(iceNote('Full ice - questions to coach@example.com') === '', 'notes with an email address dropped');
{
  const ics = 'BEGIN:VCALENDAR\nBEGIN:VEVENT\nDESCRIPTION:Full ice\nDTEND;TZID=America/Toronto:20261212T110000\nDTSTART;TZID=America/Toronto:20261212T100000\nLOCATION:204 Example Walk\, Ottawa\nSUMMARY:West Ottawa - U14AA - Gorham Practice\nUID:practice-1\nEND:VEVENT\nEND:VCALENDAR\n';
  const [p] = clubPractices(ics, club('wora'), teams).practices;
  check(p && !JSON.stringify(p).includes('Example') && p.offIce, 'a location that is only a street address isn\'t copied');
}
// Season from the home page
check(seasonFromHome('<a href="/team/14446/0/14626/393177/masterschedule"> <a href="/team/14446/0/14916/406175"> <a href="/team/12373/0/1/2">') === 14446, 'season read from the home page links');
check(seasonFromHome('<html></html>') === null, 'no links: no season (the job then uses the configured one)');
// Window
const later = clubPractices(readFileSync(new URL('wora.ics', dir), 'utf8'), club('wora'), teams, { from: '2026-12-09T00:00', to: '2026-12-31T23:59' });
check(!later.practices.some((p) => p.start < '2026-12-09'), 'practices before the window left out');

console.log(bad ? `${bad} check(s) failed` : 'All checks passed');
process.exit(bad ? 1 : 0);
