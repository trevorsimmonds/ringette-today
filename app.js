/* Ringette Today — NCRRL + Ringette Ontario tournament schedules (PWA)
 *
 * Data sources: RAMP InterActive runs ncrrl.com, gaara.ca and the tournament
 * sites. Since RAMP rebuilt its sites (Oct 2026) its JSON feed no longer works
 * and its calendar files can't be read by other websites, so a GitHub job
 * (scripts/fetch-ramp.mjs) copies the calendars into ramp.json next to the app,
 * with team, division and game IDs filled in from the sites' menus.
 * Leagues: NCRRL (AID 1648), LERQ (Quebec AA, via quebec.json) and GAARA
 * adult league (AID 2786) — see LEAGUES.
 * LERQ comes from Ringuette Québec's site, which browser apps can't read
 * directly; a scheduled GitHub job (scripts/fetch-lerq.mjs) copies it into
 * quebec.json next to the app.
 * Tournament IDs and dates live in tournaments.json.
 * Quebec tournaments come from Planitournoi via planitournoi.json, written by
 * the same kind of GitHub job (scripts/fetch-planitournoi.mjs).
 * Team IDs are shared between the league and tournaments, so following a team
 * picks up its tournament games too.
 */
(() => {
  'use strict';

  // Leagues in the order they appear in the team picker. NCRRL keeps its
  // original storage keys so existing installs don't lose their cache.
  const LEAGUES = [
    { type: 'ramp', aid: 1648, key: 'ncrrl', name: 'NCRRL', divPrefix: '', site: 'https://www.ncrrl.com' },
    { type: 'lerq', key: 'lerq', name: 'LERQ', heading: 'LERQ — Quebec AA league',
      cacheKey: 'rt.lerq', fixture: 'fixture-quebec.json',
      divOrder: ['LERQ U16 AA', 'LERQ U19 AA'],
      // Only these teams are offered in the picker; all LERQ games still count
      // for opponents and for who's on the ice before and after.
      pickerTeams: ['Ottawa', 'Nepean', 'GCRA', 'West Ottawa', 'Outaouais', 'Eastern rush', 'Eastern surge'] },
    { type: 'ramp', aid: 2786, key: 'gaara', name: 'GAARA', heading: 'GAARA — adult league', divPrefix: 'GAARA ', site: 'https://www.gaara.ca',
      divOrder: ['Black', 'Brown', 'Red', 'Blue', 'Yellow', 'Green', 'Orange', 'Purple'] },
  ];
  const RESULTS_AFTER_MIN = 90;  // a game moves to Results this long after it starts
  // Multi-pad buildings. The schedules list each pad separately, so this says
  // which pads share a building (for "Also in this building") and how to label
  // each pad. Any rink not matched here is treated as its own building.
  // pad: regex whose first capture names the pad; label: how to show it.
  const BUILDINGS = [
    { name: 'Ray Friel Centre', match: /^ray friel/i, pad: /(?:pad\s*|friel\s+)(\d)/i, label: 'Pad $1' },
    { name: 'Jim Durrell Complex', match: /^jim durr?ell|^walkley - ottawa/i, pad: /(walkley|peplinski)/i, label: '$1' },
    { name: 'Slush Puppie Complex', match: /^(centre )?slush puppie/i, pad: /(?:puppie(?: complex -)?|glace) ([a-d])\b/i, label: 'Pad $1' },
    { name: 'Nepean Sportsplex', match: /nepean sportsplex|^sportsplex \d+ - nepean/i, pad: /(?:arena|pad|sportsplex)\s*(\d)/i, label: 'Arena $1' },
    { name: 'CARDELREC Recreation Complex', match: /^cardelrec/i, pad: /cardelrec(?: recreation complex)? ([ab])\b/i, label: 'Pad $1' },
    { name: 'Walter Baker Sports Centre', match: /^walter baker/i, pad: /(?:pad |baker )([ab])\b/i, label: 'Pad $1' },
    { name: 'Carleton Ice House', match: /^carleton (ice house|university)/i, pad: /arena ([ab])\b/i, label: 'Arena $1' },
    { name: 'Bob MacQuarrie Recreation Complex', match: /^bob mac ?quarrie/i, pad: /(senecal|manley)/i, label: '$1' },
    { name: 'Fred Barrett Arena', match: /^fred barrett/i, pad: /(east|west)$/i, label: '$1' },
    { name: 'Minto Recreation Complex', match: /^minto recreation complex/i, pad: /(north|south)$/i, label: '$1' },
    { name: 'Nick Smith Centre', match: /^nick smith/i, pad: /pad ([ab])\b/i, label: 'Pad $1' },
    { name: 'Bernard Grandmaitre Arena', match: /^bernard grandmaitre/i, pad: /- (\w+)$/i, label: '$1' },
    { name: 'Bell Sensplex', match: /^bell sensplex/i, pad: /- (.+)$/i, label: '$1' },
    { name: 'Richcraft Sensplex', match: /^richcraft sensplex/i, pad: /\((.+)\)/, label: '$1' },
    { name: 'Tony Graham Recreation Complex', match: /^tony graham/i, pad: /rink ([a-d])\b/i, label: 'Rink $1' },
    { name: 'INVISTA Centre', match: /invista centre$/i, pad: /^(.+?) - invista/i, label: '$1' },
    // Pierrefonds tournament (Planitournoi): "Pfds 1"–"Pfds 4", "DDO 1"–"DDO 3"
    { name: 'Pierrefonds', match: /^pfds \d$/i, pad: /(\d)$/, label: 'Rink $1' },
    { name: 'DDO', match: /^ddo \d$/i, pad: /(\d)$/, label: 'Rink $1' },
    { name: 'Canlan Ice Sports Scarborough', match: /^canlan ice sports - scarborough/i, pad: /scarborough (\d)/i, label: 'Pad $1' },
    // Fredericton (Ed Benoit Early Bird)
    { name: "Willie O'Ree Place", match: /^willie o'?ree place/i, pad: /sheet (\d)/i, label: 'Sheet $1' },
    { name: 'Grant-Harvey Centre', match: /^grant-harvey cent/i, pad: /\/(nhl|olympic) sheet/i, label: '$1 sheet' },
  ];
  // Ringuette Québec writes rink names its own way. These Ottawa-area rinks are
  // matched to RAMP's rink names so LERQ games line up with NCRRL/GAARA games on
  // the same ice (rinks are identified by RAMP's name; the old feed's rink IDs
  // are kept here for reference). Rinks without a pad number (e.g. "Cardelrec - West Ottawa",
  // "Carleton University - Ottawa") are left unmatched on purpose.
  const RINK_ALIASES = {
    'Ray Friel 1 - Ottawa': [12436, 'Ray Friel Centre - Pad 1 (Ron Racette Arena)'],
    'Ray Friel 3 - Ottawa': [12438, 'Ray Friel Centre - Pad 3'],
    'Cardelrec A - West Ottawa': [13052, 'CARDELREC Recreation Complex A'],
    'Richmond - West Ottawa': [1730, 'Richmond Memorial Community Centre'],
    'Sportsplex 2 - Nepean': [13020, 'Nepean Sportsplex - Arena 2'],
    'Walter Baker B - Nepean': [13528, 'Walter Baker Sports Centre - Pad B'],
    'Walkley - Ottawa': [13019, 'Jim Durrell Complex - Walkley'],
    'Jim Durell Peplinski': [1438, 'Jim Durrell Complex - Peplinski'],
    'St-Laurent - Ottawa': [1801, 'St. Laurent Arena'],
    'Slush Puppie C - Gatineau': [13153, 'Slush Puppie Complex - C - Gerik Ice'],
    'Slush Puppie D - Gatineau': [13152, 'Slush Puppie Complex - D - Dilawri Ice'],
  };
  // The same ice under two RAMP names (each league names it its own way).
  // Map the extra name onto the main one so games line up.
  const SAME_RINK = {
    'Nepean Sportsplex - Pad 2 (MacDonald)': 'Nepean Sportsplex - Arena 2',  // the Allen J. MacDonald Arena
  };
  const rinkKey = (name) => { const n = String(name || 'TBD').trim(); return SAME_RINK[n] || n; };
  const LOOKAHEAD_DAYS = 31;     // download tournaments starting within this many days
  const LOOKBACK_DAYS = 7;       // …or that ended within this many days (for results)
  const LS = {
    tracked: 'rt.tracked',       // [teamId, ...]
    favs: 'rt.favs',             // [teamId, ...] — favourites (always also followed)
    upFilter: 'rt.upFilter',     // 'all' | 'fav' — Upcoming filter, remembered
    ramp: 'rt.ramp',             // {fetchedAt, data} — ramp.json (NCRRL, GAARA, RAMP tournaments)
    pt: 'rt.pt',                 // {fetchedAt, data} — planitournoi.json
    practices: 'rt.practices',   // {fetchedAt, data} — practices.json (only while the setting is on)
    showPractices: 'rt.showPractices', // true | false — Settings: show practices for favourite teams
  };
  const params = new URLSearchParams(location.search);
  const FIXTURE = params.has('fixture');
  // ?today=2026-11-20 lets you preview how the app behaves on another date.
  const TODAY_OVERRIDE = params.get('today');

  // ---------- state ----------
  const state = {
    view: 'upcoming',
    games: [],          // league + tournament, normalized, sorted by start
    league: [],         // normalized league games (all leagues)
    leagueGames: new Map(), // league key -> normalized games
    lerqUpdatedAt: null,
    rampUpdatedAt: null, // when ramp.json last changed
    tourGames: new Map(), // aid -> normalized games
    tournaments: [],    // from tournaments.json
    ptTournaments: [],  // Quebec tournaments from planitournoi.json (no games)
    teams: new Map(),   // id -> {id, name, division, league} (league teams)
    byIce: new Map(),   // "rinkId|yyyy-mm-dd" -> [games sorted]
    byBuilding: new Map(), // "bldg:name|yyyy-mm-dd" -> [games sorted]
    tracked: new Set(readJSON(LS.tracked, []).map(String)), // team IDs as strings
    fetchedAt: null,
    favs: new Set(readJSON(LS.favs, []).map(String)),
    upFilter: readJSON(LS.upFilter, 'all') === 'fav' ? 'fav' : 'all',
    teamFilter: '',
    teamOnlyMine: false,
    showPractices: readJSON(LS.showPractices, false) === true, // off by default
    practices: [],      // normalized practices (practices.json), only while showPractices
    practicesUpdatedAt: null,
  };
  for (const id of state.favs) state.tracked.add(id); // a favourite is always followed

  // Teams shared via link: #teams=123,456,lerq104:ottawa&favs=456
  (function importFromHash() {
    const h = new URLSearchParams(location.hash.slice(1));
    if (!h.has('teams') && !h.has('favs')) return;
    const ids = (k) => (h.get(k) || '').split(',').filter(Boolean);
    ids('teams').forEach((id) => state.tracked.add(id));
    ids('favs').forEach((id) => { state.favs.add(id); state.tracked.add(id); });
    saveTracked();
    history.replaceState(null, '', location.pathname + location.search);
  })();

  // ---------- helpers ----------
  function readJSON(key, fallback) {
    try { const v = localStorage.getItem(key); return v ? JSON.parse(v) : fallback; }
    catch { return fallback; }
  }
  function writeJSON(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch {}
  }
  function saveTracked() { writeJSON(LS.tracked, [...state.tracked]); writeJSON(LS.favs, [...state.favs]); }
  function shareUrl() {
    const favs = [...state.favs];
    return `${location.origin}${location.pathname}#teams=${[...state.tracked].join(',')}${favs.length ? `&favs=${favs.join(',')}` : ''}`;
  }
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  function now() {
    if (!TODAY_OVERRIDE) return new Date();
    const d = parseLocal(`${TODAY_OVERRIDE}T12:00`);
    return d || new Date();
  }
  // Feed times are the rink's local clock time with no zone. Most rinks are on
  // Ottawa time; tournaments elsewhere say so (tz in tournaments.json, e.g.
  // Fredericton = America/Moncton). Times are turned into real moments and
  // shown in the phone's own time; when the rink's clock is different, its
  // time is shown too ("9:15 AM EST · 10:15 AM AST at the rink").
  const HOME_TZ = 'America/Toronto';
  const tzParts = new Map();
  function wallClockIn(t, tz) {
    if (!tzParts.has(tz)) tzParts.set(tz, new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }));
    const p = Object.fromEntries(tzParts.get(tz).formatToParts(new Date(t)).map((x) => [x.type, x.value]));
    return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour % 24, +p.minute, +p.second);
  }
  function parseLocal(s, tz = HOME_TZ) {
    const m = /^(\d{4})-(\d\d)-(\d\d)(?:T(\d\d):(\d\d))?/.exec(s || '');
    if (!m) return null;
    const wall = Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0));
    let t = wall - (wallClockIn(wall, tz) - wall);
    t = wall - (wallClockIn(t, tz) - t);  // second pass settles daylight-saving changes
    return new Date(t);
  }
  const tzName = (d, tz) => new Intl.DateTimeFormat('en-CA', { timeZone: tz, timeZoneName: 'short' }).formatToParts(d).find((x) => x.type === 'timeZoneName').value;
  // The phone's own time zone (the app's times follow it, like the day headings).
  const VIEW_TZ = (() => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || HOME_TZ; } catch { return HOME_TZ; } })();
  // Same clock at that moment? (America/Toronto and America/Montreal are.)
  const sameClock = (d, tz) => wallClockIn(d.getTime(), tz) === wallClockIn(d.getTime(), VIEW_TZ);
  // "10:15 AM–~11:15 AM" in the phone's time. For a rink on another clock
  // (Fredericton from Ottawa): "9:15 AM–~10:15 AM EST · 10:15 AM AST at the rink".
  // The game's own card adds the rink's time on a line of its own; the short
  // lists (before/after, same building) just say whose time it is.
  function fmtRange(g, sep = '–', rink = false) {
    const tz = g.tz || HOME_TZ;
    const range = `${fmtTime(g.start)}${sep}${g.endEstimated ? '~' : ''}${fmtTime(g.end)}`;
    if (sameClock(g.start, tz)) return range;
    const zone = ` <span class="tz">${esc(tzName(g.start, VIEW_TZ))}</span>`;
    if (!rink) return range + zone;
    return `${range}${zone}<span class="rink-time">${fmtTime(g.start, tz)} <span class="tz">${esc(tzName(g.start, tz))}</span> at the rink</span>`;
  }
  const DAY = 86400000;
  const dayKey = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const fmtTime = (d, tz = VIEW_TZ) => d.toLocaleTimeString('en-CA', { hour: 'numeric', minute: '2-digit', timeZone: tz }).replace(/\s?([ap])\.?m\.?/i, (_, x) => ` ${x.toUpperCase()}M`);
  const fmtDay = (d) => d.toLocaleDateString('en-CA', { weekday: 'long', month: 'short', day: 'numeric' });
  const fmtShortDate = (d) => d.toLocaleDateString('en-CA', { month: 'short', day: 'numeric' });
  function relDay(d) {
    const today = now(); today.setHours(0, 0, 0, 0);
    const diff = Math.round((new Date(d.getFullYear(), d.getMonth(), d.getDate()) - today) / DAY);
    return diff === 0 ? 'Today' : diff === 1 ? 'Tomorrow' : diff === -1 ? 'Yesterday' : '';
  }
  function fmtGap(ms) {
    const min = Math.round(ms / 60000);
    if (min === 0) return 'back-to-back';
    const abs = Math.abs(min);
    const h = Math.floor(abs / 60), m = abs % 60;
    const txt = h ? `${h}h${m ? ` ${m}m` : ''}` : `${m}m`;
    return min < 0 ? `overlaps ${txt}` : `${txt} gap`;
  }
  // "Ottawa Ice U14A - Reilly (4)" -> "Ottawa Ice U14A - Reilly"
  const cleanName = (n) => String(n || 'TBD').replace(/\s*\(\d+\)\s*$/, '').trim();

  async function getJSON(url) {
    const res = await fetch(url, { cache: 'no-store' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
  }




  // ---------- data ----------
  // A team on a RAMP game. For tournaments with matchTeams (teams registered
  // outside Ringette Ontario, so their IDs differ), resolvePtTeams() later swaps
  // the ID for the matching followed team's. In other RAMP tournaments a team
  // that isn't an NCRRL/GAARA team (e.g. Eastern Ontario U19AA Rush, which you
  // follow through LERQ) is matched to its LERQ team the same way.
  function rampTeam(tid, rawName, score, division, source) {
    const id = tid != null ? String(tid) : null;
    const t = { id: source && source.matchTeams && id ? `ramp:${id}` : id, name: cleanName(rawName), score };
    if (source && source.matchTeams && id) Object.assign(t, { ptId: t.id, ptName: t.name, division: division || '' });
    else if (source && id) Object.assign(t, { rampId: id, ptName: t.name, division: division || '' });
    return t;
  }
  function normalize(raw, source, league) {
    return raw
      .filter((g) => !g.trash && !g.deletedDate)
      .map((g) => {
        const tz = (source && source.tz) || HOME_TZ;
        const start = parseLocal(g.sDate, tz);
        let end = parseLocal(g.eDate, tz);
        if (end && start && end <= start) end = null; // some feeds repeat the start time as the end
        return {
          key: `${source ? source.aid : league ? league.aid : 'L'}-${g.GID}`,
          id: g.GID,
          did: g.homeDID || null,        // division ID, needed for the box score link
          start,
          end,                           // may be null for tournaments; filled in rebuild()
          endEstimated: !end,
          tz,
          arena: String(g.ArenaName || 'TBD').trim(),
          rinkId: rinkKey(g.ArenaName),
          home: { ...rampTeam(g.homeTID, g.HomeTeamName, g.homeScore, g.HomeDivision || g.AwayDivision, source), did: g.homeDID || null },
          away: { ...rampTeam(g.awayTID, g.AwayTeamName, g.awayScore, g.AwayDivision || g.HomeDivision, source), did: g.awayDID || g.homeDID || null },
          division: `${league ? league.divPrefix : ''}${g.HomeDivision || g.AwayDivision || ''}`,
          baseDivision: g.HomeDivision || g.AwayDivision || '',
          league: league || null,
          type: g.GameTypeName || '',
          notes: (g.notes || '').trim(),
          completed: !!g.completed,
          cancelled: !!(g.cancelledHome || g.cancelledAway || g.rainout),
          tournament: source || null,   // {aid, name, short} for tournament games
          homeSlot: g.homeSlot || null,  // original playoff labels ("Winner Semi 1 U14A"), kept by the job
          awaySlot: g.awaySlot || null,
        };
      })
      .filter((g) => g.start);
  }

  // Club practices from practices.json (see scripts/fetch-practices.mjs): each
  // has its rink, times, the team(s) on the ice (NCRRL team IDs when known)
  // and the club's note about the ice ("Full ice", "Shared with U12A - Mackey").
  function normalizePractices(data) {
    return (data && data.practices || []).map((p) => {
      const start = parseLocal(p.start);
      let end = parseLocal(p.end);
      if (start && (!end || end <= start)) end = new Date(start.getTime() + 3600000);
      return {
        key: `PR-${p.id}`, practice: true, id: p.id,
        start, end, endEstimated: !p.end,
        arena: String(p.arena || 'TBD').trim(), rinkId: rinkKey(p.arena),
        teams: (p.teams || []).map((t) => ({ id: t.id ? String(t.id) : null, name: t.name })),
        note: p.note || '', offIce: !!p.offIce,
        division: 'Practice', cancelled: false, completed: false, tournament: null, league: null,
      };
    }).filter((p) => p.start);
  }

  // LERQ games from quebec.json (see scripts/fetch-lerq.mjs). No end times are
  // published, so ends are estimated. Scores come from each game's own page.
  const slug = (s) => String(s).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  function normalizeLerq(data, league) {
    const names = Object.fromEntries((data.leagues || []).map((l) => [l.id, l.name]));
    return (data.games || []).map((g) => {
      const div = names[g.league] || 'LERQ';
      const alias = RINK_ALIASES[g.arena];
      const team = (n, score) => ({ id: `lerq${g.league}:${slug(n)}`, name: n, score: score ?? null });
      return {
        key: `Q-${g.num}`,
        detailId: g.detailId || null,  // Ringuette Québec's game page (box score)
        lerqLeague: g.league,          // 104 = U16 AA, 105 = U19 AA (for the standings link)
        id: g.num,
        start: parseLocal(`${g.date}T${g.time}`),
        end: null,
        endEstimated: true,
        arena: alias ? alias[1] : g.arena,
        rinkId: alias ? alias[1] : `lerq:${g.arena}`,
        home: team(g.home, g.score && g.score.home),
        away: team(g.away, g.score && g.score.away),
        division: div,
        baseDivision: div,
        league,
        type: '',
        notes: '',
        completed: !!g.score,
        cancelled: false,
        tournament: null,
      };
    }).filter((g) => g.start);
  }

  // ---------- Quebec tournaments (Planitournoi, via planitournoi.json) ----------
  // See scripts/fetch-planitournoi.mjs. Planitournoi has its own team IDs and
  // names ("Nepean 16AA", "GCRA U16AA - DEARING"), so its teams are matched to
  // the league teams you follow by club name plus age and level.
  const PT_RINK_ALIASES = {
    'Centre Slush Puppie - Glace C': [13153, 'Slush Puppie Complex - C - Gerik Ice'],
    'Centre Slush Puppie - Glace D': [13152, 'Slush Puppie Complex - D - Dilawri Ice'],
  };
  // Club names written differently across leagues and tournaments → one name.
  const CLUB_ALIASES = [
    [/^(west ottawa( wild)?|wora)$/, 'west ottawa'],  // WORA: West Ottawa Ringette Association
    [/^nepean( ravens)?$/, 'nepean'],
    [/^ottawa( ice)?$/, 'ottawa ice'],
    [/^(cora( city of ottawa)?|city of ottawa)( ice| ringette association)?$/, 'ottawa ice'],  // City of Ottawa Ringette Association (spelled out at Pierrefonds 2027)
    [/^eastern( ontario)? rush$/, 'eastern rush'],
    [/^eastern( ontario)? surge$/, 'eastern surge'],
    [/^(gcra|gloucester cumberland( devils)?)$/, 'gcra'],
    [/^metcalfe( hornets)?$/, 'metcalfe'],
    [/^arnprior( devils)?$/, 'arnprior'],
    [/^(clarence )?rockland( falcons)?$|^clarence( rockland)?( falcons)?$/, 'clarence rockland'],
    [/^(kingston( panthers)?|kra)$/, 'kingston'],  // KRA: Kingston Ringette Association
    [/^(upper ottawa valley|uov)$/, 'upper ottawa valley'],
    [/^(extreme (de l )?)?outaouais$/, 'outaouais'],
    [/^lac (saint|st) louis( lsl)?$|^lsl$/, 'lsl'],
  ];
  const plain = (s) => String(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  function clubOf(name) {
    const [base, coach = ''] = String(name).split(/\s+-\s+/);
    let key = plain(base).replace(/\(.*?\)/g, ' ').replace(/[^a-z0-9]+/g, ' ').trim().split(' ')
      .filter((w) => w && !/^(u|m)?\d{1,2}(aa|bb|a|b|c)?$/.test(w) && !/^(aa|bb|a|b|c|fem|feminin|fun\d?)$/.test(w))
      .join(' ');
    const raw = key;
    for (const [re, to] of CLUB_ALIASES) if (re.test(key)) { key = to; break; }
    return { key, raw, coach: plain(coach).trim() };
  }
  // Quebec age names, as Planitournoi divisions use them ("Fém Junior B" = U16 B).
  const QC_AGES = { novice: 10, atome: 12, benjamin: 14, benjamine: 14, junior: 16, cadet: 19, cadette: 19 };
  function ageLevel(s) {
    const m = /\b[um]\s?(\d{1,2})\s?(aa|bb|a|b|c)?\b/i.exec(s || '') || /\b(\d{2})\s?(aa|bb|a|b|c)\b/i.exec(s || '');
    if (m) return { age: +m[1], level: (m[2] || '').toUpperCase() };
    const q = /\b(novice|atome|benjamine?|junior|cadette?)\b\s*(aa|bb|a|b|c)?\b/i.exec(plain(s || ''));
    if (q) return { age: QC_AGES[q[1].toLowerCase()], level: (q[2] || '').toUpperCase() };
    // FUN levels by age group: FUN1 ~U7, FUN2 U9, FUN3 U10 (Quebec's Novice).
    const f = /\bfun\s?([123])\b/i.exec(s || '');
    return f ? { age: { 1: 7, 2: 9, 3: 10 }[f[1]], level: '' } : null;
  }
  // Club and coach guesses for a tournament team name, best first. Some names
  // have no " - " before the coach ("West Ottawa U16B Irvine"), so shorter
  // leading parts of the name are also tried as the club, the rest as the coach.
  function clubGuesses(name) {
    const c = clubOf(name);
    const out = [c];
    if (!c.coach) {
      const w = c.key.split(' ');
      for (let i = w.length - 1; i >= 1; i--) {
        let key = w.slice(0, i).join(' ');
        const raw = key;
        for (const [re, to] of CLUB_ALIASES) if (re.test(key)) { key = to; break; }
        out.push({ key, raw, coach: w.slice(i).join(' ') });
      }
      // Club last ("U16A Sirenko WORA"): only trusted when the coach matches too.
      for (let i = 1; i < w.length; i++) {
        let key = w.slice(i).join(' ');
        const raw = key;
        for (const [re, to] of CLUB_ALIASES) if (re.test(key)) { key = to; break; }
        out.push({ key, raw, coach: w.slice(0, i).join(' '), suffix: true });
      }
    }
    return out;
  }
  const teamMatchCache = new Map();
  function matchLeagueTeam(name, division) {
    const k = `${name}|${division}`;
    if (teamMatchCache.has(k)) return teamMatchCache.get(k);
    const fromDiv = ageLevel(division), fromName = ageLevel(name);
    const al = fromDiv ? { age: fromDiv.age, level: fromDiv.level || (fromName && fromName.age === fromDiv.age ? fromName.level : '') } : fromName;
    let hit = null;
    if (al) {
      const sameAge = [...state.teams.values()].filter((t) => {
        const tl = ageLevel(t.baseDivision || t.division) || ageLevel(t.name);
        return tl && tl.age === al.age && (!tl.level || !al.level || tl.level === al.level);
      });
      // A coach's name is the surest sign: "Ottawa-Lachapelle" is West Ottawa
      // Wild U19B - Lachapelle, even though a plain "Ottawa" usually means
      // Ottawa Ice. Only when exactly one same-age team has that coach and its
      // name has the club words too.
      for (const club of clubGuesses(name)) {
        if (!club.coach || !club.raw) continue;
        const words = club.raw.split(' ');
        const byCoach = sameAge.filter((t) => {
          const c = clubOf(t.name);
          return c.coach === club.coach && words.every((w) => c.key.split(' ').includes(w) || plain(t.name).split(/[^a-z0-9]+/).includes(w));
        });
        if (byCoach.length === 1) { hit = byCoach[0]; break; }
      }
      if (!hit) for (const club of clubGuesses(name)) {
        if (!club.key) continue;
        const cands = sameAge.filter((t) => clubOf(t.name).key === club.key);
        if (!cands.length) continue;
        if (club.suffix) { const c = cands.find((t) => clubOf(t.name).coach === club.coach); if (c) { hit = c; break; } continue; }
        hit = (club.coach && cands.find((t) => plain(t.name).includes(club.coach)))
          || cands.find((t) => state.tracked.has(t.id)) || cands[0];
        break;
      }
    }
    teamMatchCache.set(k, hit);
    return hit;
  }
  // "Gagnant match 1930" → "Winner of game 1930", etc.
  const ptPlaceholder = (n) => n
    .replace(/quarts? de finale/i, 'Quarter-final').replace(/demi-finale/i, 'Semi-final')
    .replace(/finale consolation/i, 'Consolation final').replace(/\bfinale\b/i, 'Final')
    .replace(/meilleure? (\d+)\s*(?:ème|eme|e|ère|ere|re)\s*pos\.?/i, 'Best #$1')
    .replace(/groupe (\w+) pos\.? ?(\d+)/i, 'Group $1 #$2')
    .replace(/gagnant (?:du )?match (\w+)/i, 'Winner of game $1').replace(/perdant (?:du )?match (\w+)/i, 'Loser of game $1')
    .replace(/^(Quarter-final|Semi-final|Consolation final|Final) (?=\S)/, '$1 · ');
  const ptShort = (name) => name
    .replace(/^(la coupe|le défi|tournoi)\s+(de ringuette\s+|ringuette\s+)?(de la |de l'|des |du |de |d')?/i, '')
    .replace(/\s+(édition\s+)?20\d\d$/i, '').trim() || name;

  const PT_ROUND = /^(finale consolation|finale|demi-finale|quart de finale|huiti[eè]me de finale)\b/i;
  const ptRoundOf = (g) => {
    for (const x of [g.home, g.away]) {
      const r = (x.round || '').trim() || (!x.id && (PT_ROUND.exec(x.name || '') || [])[1]) || '';
      if (r) return r.toLowerCase();
    }
    return null;
  };

  function normalizePt(data) {
    const out = new Map();
    for (const t of data.tournaments || []) {
      if (!tournamentWindow(t).active) continue;
      const source = { aid: `pt${t.id}`, name: t.name, short: ptShort(t.name), source: 'pt', url: t.url,
        standings: t.standings || {},
        standingsAll: t.slug ? `https://www.planitournoi.com/tournois/ringuette/canada/${t.province || 'quebec'}/classements/${t.slug}-${t.id}.html` : null };
      out.set(source.aid, (t.games || []).map((g) => {
        const alias = PT_RINK_ALIASES[g.arena];
        const al = ageLevel(g.division);
        const division = al ? `U${al.age}${al.level ? ` ${al.level}` : ''}` : g.division;
        const team = (x, score) => ({
          id: x.id ? `pt:${x.id}` : null, ptId: x.id ? `pt:${x.id}` : null, ptName: x.name, division: g.division,
          name: x.id ? x.name : ptPlaceholder(x.name), score: score ?? null,
        });
        return {
          key: `P-${t.id}-${g.num ?? `${g.date}${g.time}${g.arena}`}`,
          id: g.num ?? g.code ?? null, gameId: g.gameId || null,
          start: parseLocal(`${g.date}T${g.time}`),
          end: null, endEstimated: true,
          arena: alias ? alias[1] : g.arena,
          rinkId: alias ? alias[1] : `pt:${g.arena}`,
          home: team(g.home, g.score && g.score.home),
          away: team(g.away, g.score && g.score.away),
          division, baseDivision: division, ptDivision: g.division,
          // The round, from the teams ("Finale") or the placeholder ("Finale Gagnant match 0115").
          ptRound: ptRoundOf(g),
          league: null, type: '', notes: '',
          completed: !!g.score, cancelled: false,
          tournament: source,
        };
      }).filter((g) => g.start));
    }
    return out;
  }
  function applyPt(data) {
    for (const k of [...state.tourGames.keys()]) if (String(k).startsWith('pt')) state.tourGames.delete(k);
    state.ptTournaments = (data.tournaments || []).map(({ games, ...t }) => ({ ...t, n: (games || []).length }));
    state.ptUpdatedAt = data.updatedAt ? new Date(data.updatedAt) : null;
    for (const [k, games] of normalizePt(data)) state.tourGames.set(k, games);
  }
  // Link Planitournoi teams to followed league teams (needs state.teams).
  function resolvePtTeams() {
    teamMatchCache.clear();
    for (const games of state.tourGames.values()) {
      for (const g of games) for (const t of [g.home, g.away]) {
        if (t.rampId) {
          // RAMP tournament team: keep its own ID if it's a league team we
          // know; otherwise use the matching LERQ team, if there is one.
          const hit = state.teams.has(t.rampId) ? null : matchLeagueTeam(t.ptName, t.division);
          const lerq = hit && hit.league && hit.league.key === 'lerq' ? hit : null;
          t.id = lerq ? lerq.id : t.rampId;
          t.logoName = lerq ? lerq.name : null;
          t.logoLeague = lerq ? lerq.league : null;
          continue;
        }
        if (!t.ptId) continue; // placeholder ("Winner of game 1930")
        const hit = matchLeagueTeam(t.ptName, t.division);
        t.id = hit ? hit.id : t.ptId;
        t.logoName = hit ? hit.name : null;
        t.logoLeague = hit ? hit.league : null;
      }
    }
  }

  function rebuild() {
    state.league = [];
    for (const l of LEAGUES) state.league.push(...(state.leagueGames.get(l.key) || []));
    const all = [...state.league];
    for (const games of state.tourGames.values()) all.push(...games);
    all.sort((a, b) => a.start - b.start || a.arena.localeCompare(b.arena));

    state.games = all;
    state.teams = new Map();
    for (const g of state.league) {
      for (const t of [g.home, g.away]) {
        if (g.league && g.league.pickerTeams && !g.league.pickerTeams.includes(t.name)) continue;
        if (t.id && !state.teams.has(t.id)) state.teams.set(t.id, { id: t.id, name: t.name, division: g.division, baseDivision: g.baseDivision, league: g.league });
      }
    }
    resolvePtTeams();
    computeBrackets(all);
    if (applyLive()) { resolvePtTeams(); computeBrackets(all); }
    // Practices share the ice with games: they're in before/after, "Also here"
    // and the rink card (only while the setting is on).
    const onIce = state.showPractices && state.practices.length
      ? [...all, ...state.practices].sort((a, b) => a.start - b.start || a.arena.localeCompare(b.arena))
      : all;
    state.byIce = new Map();
    for (const g of onIce) {
      if (g.cancelled) continue;
      const k = `${g.rinkId}|${dayKey(g.start)}`;
      if (!state.byIce.has(k)) state.byIce.set(k, []);
      state.byIce.get(k).push(g);
    }
    // Tournaments often leave out end times: assume the ice turns over at the
    // next game's start (if within 2 h), otherwise one hour.
    for (const list of state.byIce.values()) {
      list.forEach((g, i) => {
        if (g.end) return;
        const next = list.slice(i + 1).find((x) => !x.practice);  // practices (a setting) don't change game times
        const gap = next ? next.start - g.start : Infinity;
        g.end = new Date(g.start.getTime() + (gap > 0 && gap <= 2 * 3600000 ? gap : 3600000));
      });
    }
    for (const g of all) if (!g.end) g.end = new Date(g.start.getTime() + 3600000);
    // Listed end times are shown as the source has them, even when they run
    // into the next game on the same ice (Ajax 2026 lists every game as two
    // hours, with a game every hour). The Thursday check counts these so the
    // organizer can be told; the app doesn't change them.
    state.overlapEnds = new Map();  // tournament → games ending after the next one on that ice starts
    for (const list of state.byIce.values()) {
      list.forEach((g, i) => {
        const next = list.slice(i + 1).find((x) => x.start > g.start && !x.practice);
        if (g.tournament && next && next.start < g.end) state.overlapEnds.set(g.tournament.aid, (state.overlapEnds.get(g.tournament.aid) || 0) + 1);
      });
    }
    state.byBuilding = new Map();
    for (const g of onIce) {
      if (g.cancelled) continue;
      const b = buildingOf(g.arena);
      if (!b.key.startsWith('bldg:')) continue;
      const k = `${b.key}|${dayKey(g.start)}`;
      if (!state.byBuilding.has(k)) state.byBuilding.set(k, []);
      state.byBuilding.get(k).push(g);
    }
  }

  const buildingCache = new Map();
  function buildingOf(arena) {
    if (buildingCache.has(arena)) return buildingCache.get(arena);
    let out = { key: `rink:${arena}`, name: arena, pad: '' };
    for (const b of BUILDINGS) {
      if (!b.match.test(arena)) continue;
      const m = b.pad.exec(arena);
      // Tidy the pad name: "c" -> "C", "EAST" -> "East", "walkley" -> "Walkley"; keep "OT", "CUPE 109" as is.
      const raw = m ? m[1] : '';
      const tidy = raw.length === 1 ? raw.toUpperCase()
        : /^[A-Z]{4,}$/.test(raw) ? raw[0] + raw.slice(1).toLowerCase()
        : raw[0] ? raw[0].toUpperCase() + raw.slice(1) : '';
      const pad = m ? b.label.replace('$1', tidy) : '';
      out = { key: `bldg:${b.name}`, name: b.name, pad };
      break;
    }
    // Any other rink named like "Delpark Homes Centre - Pad 2", "X - Arena B" or
    // "X - Rink 3" belongs with the other pads of "X".
    if (out.key.startsWith('rink:')) {
      const m = /^(.+?)\s+[-–]\s+(pad|arena|rink|ice)\s+([a-z]|\d{1,2})\b/i.exec(arena);
      if (m) {
        const kind = m[2][0].toUpperCase() + m[2].slice(1).toLowerCase();
        out = { key: `bldg:${m[1].trim()}`, name: m[1].trim(), pad: `${kind} ${m[3].toUpperCase()}` };
      }
    }
    // The same without a dash: "Ajax Community Arena 3", "Don Beer Arena 1",
    // "Countryside Arena Pad 2" (building "Ajax Community Arena", pad "Arena 3").
    if (out.key.startsWith('rink:')) {
      const m = /^(.+?)\s+(pad|arena|rink|ice)\s+([a-z]|\d{1,2})$/i.exec(arena.trim());
      if (m) {
        const kind = m[2][0].toUpperCase() + m[2].slice(1).toLowerCase();
        const name = kind === 'Arena' ? `${m[1].trim()} Arena` : m[1].trim();
        out = { key: `bldg:${name}`, name, pad: `${kind} ${m[3].toUpperCase()}` };
      }
    }
    // Just a number on the end: "Iroquois Park Sports Centre 5" (Whitby 2027),
    // "Centre des glaces Gilles-Chabot 2" (building "Iroquois Park Sports
    // Centre", pad "Pad 5"). One or two digits only, so "Arena 2000" stays a
    // name, and at least two words before the number, so a bare "Rink 2" or
    // "Centre 1" isn't taken for a building.
    if (out.key.startsWith('rink:')) {
      const m = /^(\S*[a-z]\S*(?:\s+\S+)+?)\s+#?(\d{1,2})$/i.exec(arena.trim());
      if (m) out = { key: `bldg:${m[1]}`, name: m[1], pad: `Pad ${m[2]}` };
    }
    buildingCache.set(arena, out);
    return out;
  }

  // Games on other pads of the same building that overlap this game's time.
  function alsoInBuilding(g) {
    const b = buildingOf(g.arena);
    if (!b.key.startsWith('bldg:')) return [];
    return (state.byBuilding.get(`${b.key}|${dayKey(g.start)}`) || [])
      .filter((x) => x !== g && x.rinkId !== g.rinkId && x.start < g.end && x.end > g.start);
  }

  // A game in a known building whose listing doesn't say which pad
  // (e.g. Ringuette Québec's "Cardelrec - West Ottawa").
  function padUnknown(g) {
    const b = buildingOf(g.arena);
    return b.key.startsWith('bldg:') && !b.pad;
  }

  // Before/after on the same ice. When the pad isn't known we don't guess:
  // the nearest games anywhere in the building are shown instead, flagged
  // `sameBuilding` so the card can say the pad isn't confirmed. A game on a
  // known pad falls back to pad-unknown games in its building only when its
  // own ice has nothing on that side.
  function iceNeighbours(g) {
    const list = state.byIce.get(`${g.rinkId}|${dayKey(g.start)}`) || [];
    const i = list.indexOf(g);
    // Something starting at the same time on the same ice is sharing it (two
    // practices on half ice each), not before or after.
    let before = i > 0 ? list.slice(0, i).reverse().find((x) => x.start < g.start) || null : null;
    let after = i >= 0 ? list.slice(i + 1).find((x) => x.start > g.start) || null : null;
    const b = buildingOf(g.arena);
    if (b.key.startsWith('bldg:') && (!before || !after || padUnknown(g))) {
      const bl = (state.byBuilding.get(`${b.key}|${dayKey(g.start)}`) || [])
        .filter((x) => x !== g && x.rinkId !== g.rinkId && (padUnknown(g) || padUnknown(x))
          // games at the same time are on another pad — those go in "Also here"
          && !(x.start < g.end && x.end > g.start));
      const prev = bl.filter((x) => x.start < g.start).pop() || null;
      const next = bl.find((x) => x.start > g.start) || null;
      const closer = (own, other, isBefore) => !own ? other
        : !other ? own
        : (isBefore ? other.start > own.start : other.start < own.start) ? other : own;
      before = padUnknown(g) ? closer(before, prev, true) : before || prev;
      after = padUnknown(g) ? closer(after, next, false) : after || next;
    }
    return { before, after, list };
  }

  // ---------- playoff brackets (RAMP) ----------
  // The job keeps each playoff game's original labels (homeSlot/awaySlot):
  // "2nd Place U14A" on a semi, "Winner Semi 1 U14A" on a final, "Loser Semi 2
  // U14A" on a bronze game. RAMP is often slow to put the semi winners into the
  // final, so while a final still shows "Winner Semi …", g.bracket lists for
  // each semi the team(s) that can still come out of it. Only clear brackets:
  // the number of semis must match the labels, and their teams must be known.
  // Games fed by standings ("1st Place") are never worked out here.
  // Also "Winner of Game 207" (Fredericton): the final names the semis by game
  // number. The job doesn't keep RAMP's game numbers, so those finals are
  // matched by count: as many earlier playoff games as numbers named.
  // And "Winner 4th vs 1st" (Ajax) or "WINNER of 2v3" (Burlington): the winner
  // of the semi between those two places.
  const SEMI_REF = /\b(winner|loser)\b.*\bsemi|\bsemi\b.*\b(winner|loser)\b|\b(winner|loser) of game\s*#?\s*\d+|\b(winner|loser)\s+(?:of\s+)?\d+(?:st|nd|rd|th)?\s*vs?\.?\s*\d+(?:st|nd|rd|th)?\b/i;
  const semiKind = (label) => { const m = SEMI_REF.exec(label || ''); return m ? (m[1] || m[2] || m[3] || m[4]).toLowerCase() : null; };
  // Which semi a label points at: "Semi 2" → "2", "Game 207" → "207", "4th vs 1st" → "1-4".
  // "Highest Ranked Winner of Semi-Final" and "2nd Highest Ranked Winner…"
  // (Burlington) are two different semis, though not which one is which.
  const semiRef = (l) => {
    const m = /semi\s*-?\s*(\d+)/i.exec(l) || /semi\s*-?\s*final\s*(\d+)/i.exec(l) || /of game\s*#?\s*(\d+)/i.exec(l);
    if (m) return m[1];
    const r = /(?:(\d+)(?:st|nd|rd|th)\s+)?highest ranked (?:winner|loser)/i.exec(l);
    if (r) return `rank ${r[1] || 1}`;
    const v = /\b(\d+)(?:st|nd|rd|th)?\s*vs?\.?\s*(\d+)(?:st|nd|rd|th)?\b/i.exec(l);
    return v ? [+v[1], +v[2]].sort((a, b) => a - b).join('-') : undefined;
  };
  const isSlotName = (n) => {
    const x = String(n ?? '').trim();
    return !x || x === 'TBD' || /^(home|away)$/i.test(x) || /^[WL]\.?\s*[SQ]\.?\s*F\.?\s*\d*$/i.test(x)  // "WSF": the job spells it out
      || /^(\d+\s*(st|nd|rd|th)\b|winner|loser|tbd|tba|to be determined|semi|final|pool|group|quarter)/i.test(x)
      || /\b(semi|winner|loser|quarter final|\d+(st|nd|rd|th) (place|ranked))\b|\bfinal$/i.test(x);
  };
  const PLAIN_FINAL = /\bfinale?\b/i;
  const NOT_FINAL = /semi|demi|quart|quarter|consol|bronze|petite|3rd|third|winner|loser|gagnant|perdant/i;
  // Some divisions run as separate pools, each with its own playoff ("U12A
  // PURPLE 1st Place" / "U12A YELLOW…", Ajax 2026). A game's pool is the one
  // its labels name, if they name exactly one ("1st Pool A vs 2nd Pool B" is a
  // cross-pool game and stays with the whole division).
  const POOL_WORD = /\b(?:pool|group|groupe)\s+([a-z0-9]+)\b|\b(purple|yellow|red|blue|green|white|black|gold|silver|orange|pink|grey|gray|navy|maroon|teal)\b/gi;
  const poolOf = (g) => {
    const found = new Set();
    for (const l of [g.homeSlot, g.awaySlot]) for (const m of String(l || '').matchAll(POOL_WORD)) found.add((m[1] ? `pool ${m[1]}` : m[2]).toLowerCase());
    return found.size === 1 ? [...found][0] : '';
  };
  // "2nd" vs "1st" (Cambridge), "U19B: 2nd Ranked Team" vs "U19B: 1st Ranked
  // Team" (Burlington). Not "1st Pool A vs 2nd Pool B": that's a semi.
  const isTopTwo = (g) => {
    const ls = [g.homeSlot, g.awaySlot].map((l) => String(l || ''));
    const places = ls.map((l) => [...l.matchAll(/\b(\d+)(?:st|nd|rd|th)\b/gi)].map((m) => m[1]).join());
    const pools = ls.map((l) => [...l.matchAll(POOL_WORD)].map((m) => m[0].toLowerCase()).join());
    return places.sort().join('|') === '1|2' && pools[0] === pools[1];
  };
  // How many semis a division's later games are fed by: "Winner Semi 1" and
  // "Winner Semi 2" name two; one "Winner Semi" (no number) names one; and a
  // final with "Winner Semi-Final" on both sides ("WSF vs WSF", Whitby 2027)
  // is fed by two. Mixed wording (some numbered, some not): -1, unknown.
  const semisNamed = (fed) => {
    const refs = fed.flatMap((g) => [g.homeSlot, g.awaySlot].filter((l) => semiKind(l))).map(semiRef);
    if (refs.every(Boolean)) return new Set(refs).size;
    if (refs.some(Boolean)) return -1;
    return Math.max(...fed.map((g) => [g.homeSlot, g.awaySlot].filter((l) => semiKind(l)).length));
  };
  const bracketKey = (g) => `${g.tournament ? `t${g.tournament.aid}` : `l${g.league ? g.league.key : ''}`}|${g.baseDivision}|${poolOf(g)}`;
  function computeBrackets(all) {
    const groups = new Map();
    for (const g of all) {
      g.bracket = null; g.round = null;
      if (g.ptRound === 'finale') g.round = 'Final';  // Quebec tournaments say so on the page
      if (!(g.homeSlot || g.awaySlot) || g.cancelled) continue;
      const k = bracketKey(g);
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(g);
    }
    for (const list of groups.values()) {
      // A final whose teams come from the standings ("U16 B Final", Arnprior
      // 2026): no semis named, but it's still the final (Champions banner).
      for (const g of list) {
        const ls = [g.homeSlot, g.awaySlot].filter(Boolean);
        if (ls.length && ls.every((l) => PLAIN_FINAL.test(l) && !NOT_FINAL.test(l))) g.round = 'Final';
      }
      const fed = list.filter((g) => semiKind(g.homeSlot) || semiKind(g.awaySlot));
      if (!fed.length) {
        // No game feeds another: the top two teams meeting in the division's
        // last playoff game is the final. (FUN divisions have no finals.)
        const top = list.filter(isTopTwo);
        if (top.length === 1 && !/\bfun\s*\d/i.test(top[0].baseDivision || '') && list.every((g) => g.start <= top[0].start)) top[0].round = 'Final';
        continue;
      }
      for (const g of fed) {
        // Both sides from earlier games: final (winners) or bronze (losers).
        // One side only: "1st Place vs Winner 3rd vs 2nd" (Ajax) is a final, but
        // "2nd Place vs Loser of Game 33" (Kingston's step-ladder) is a semi.
        const kinds = [semiKind(g.homeSlot), semiKind(g.awaySlot)];
        if (kinds[0] && kinds[0] === kinds[1]) g.round = kinds[0] === 'winner' ? 'Final' : 'Bronze';
        else if (kinds.includes('winner') && !kinds.includes('loser')) g.round = 'Final';
      }
      // "Winner of Game ###" can also feed semis from quarter-finals: only the
      // last such games are the final (and bronze).
      if (fed.some((g) => /of game/i.test(`${g.homeSlot} ${g.awaySlot}`))) {
        const last = Math.max(...fed.map((g) => g.start.getTime()));
        for (const g of fed) if (g.start.getTime() < last - 3 * 3600000) g.round = null;
      }
      const firstFed = Math.min(...fed.map((g) => g.start.getTime()));
      const semis = list.filter((g) => !semiKind(g.homeSlot) && !semiKind(g.awaySlot) && g.start.getTime() < firstFed);
      const expected = semisNamed(fed);
      if (expected < 1 || semis.length !== expected) continue;
      if (semis.some((x) => isSlotName(x.home.name) || isSlotName(x.away.name))) continue;  // semi teams not known yet
      for (const x of semis) x.round = 'Semi-final';
      for (const g of fed) {
        if (!g.round) continue;
        const kind = g.round === 'Final' ? 'winner' : 'loser';
        const sides = [['home', g.homeSlot], ['away', g.awaySlot]].filter(([, l]) => semiKind(l));
        const open = sides.filter(([side]) => isSlotName(g[side].name));
        if (!open.length) continue;
        const filled = sides.filter(([side]) => !isSlotName(g[side].name)).map(([side]) => g[side]);
        const slots = [];
        for (const x of semis) {
          const decided = x.completed && x.home.score != null && x.away.score != null && x.home.score !== x.away.score;
          const win = decided ? (x.home.score > x.away.score ? x.home : x.away) : null;
          const team = decided ? (kind === 'winner' ? win : win === x.home ? x.away : x.home) : null;
          if (team && filled.some((f) => (f.id && f.id === team.id) || f.name === team.name)) continue;  // RAMP already has it
          slots.push({ semi: x, team, options: team ? [team] : [x.away, x.home] });
        }
        if (slots.length !== open.length) continue;
        g.bracket = { kind, slots, open: open.map(([side]) => side) };
      }
    }
  }
  const bracketTeams = (g) => (g.bracket ? g.bracket.slots.flatMap((x) => x.options) : []);
  const isTracked = (g) => g.practice ? g.teams.some((t) => state.tracked.has(t.id))
    : state.tracked.has(g.home.id) || state.tracked.has(g.away.id) || bracketTeams(g).some((t) => state.tracked.has(t.id));
  const isFav = (g) => g.practice ? g.teams.some((t) => state.favs.has(t.id))
    : state.favs.has(g.home.id) || state.favs.has(g.away.id) || bracketTeams(g).some((t) => state.favs.has(t.id));

  // ---------- live scores (Cloudflare helper, worker/) ----------
  // The GitHub job only runs every so often, and GitHub often runs it late. So
  // while a game you follow is on (from its start until the GitHub data has its
  // final), and for the semis and the final of a bracket you're watching, the
  // app asks the live-score helper about once a minute, only while it's on
  // screen. The helper reads RAMP's game pages; its answers are layered over
  // the GitHub data: the score shows as "LIVE · as of …", never as a final,
  // and teams RAMP has put into a playoff game are filled in. The official
  // final (and the Champions/Finalists banners) still come from the GitHub
  // data. If the helper doesn't answer, nothing changes and it's left alone
  // for a few minutes.
  const LIVE_URL = 'https://ringette-live.ringettetoday.workers.dev';
  const LIVE_EVERY_MS = 60000, LIVE_PAUSE_MS = 5 * 60000, LIVE_TIMEOUT_MS = 6000, LIVE_MAX = 10;
  const LIVE_BEFORE_MS = 5 * 60000, LIVE_AFTER_MS = 6 * 3600000;
  const live = { data: new Map(), pausedUntil: 0, busy: false };  // "site:game" -> { score, teams, asOf }
  function liveSite(g) {
    if (g.tournament) {
      if (g.tournament.source === 'pt') return null;
      if (g.tournament.site) return /frederictonearlybird\.ca/i.test(g.tournament.site) ? 'fredericton' : null;
      return 'ontario';
    }
    return g.league && (g.league.key === 'ncrrl' || g.league.key === 'gaara') ? g.league.key : null;
  }
  const ptTid = (g) => (g.tournament && g.tournament.source === 'pt' ? String(g.tournament.aid).replace(/^pt/, '') : null);
  const liveKey = (g) => {
    const tid = ptTid(g);
    // Planitournoi's own game ID: every game has one (not every tournament has game numbers).
    if (tid) return g.gameId ? `pt:${tid}:${g.gameId}` : g.id != null ? `pt:${tid}:${g.id}` : null;
    const site = liveSite(g);
    return site && g.id ? `${site}:${g.id}` : null;
  };
  function liveWanted() {
    const t = now().getTime();
    const on = (x) => x.start.getTime() <= t + LIVE_BEFORE_MS && x.start.getTime() >= t - LIVE_AFTER_MS;
    const out = new Set();
    const add = (x) => { const k = liveKey(x); if (k) out.add(k); };
    for (const g of state.games) {
      if (g.cancelled) continue;
      const mine = state.tracked.has(g.home.id) || state.tracked.has(g.away.id);
      if (mine && !g.completed && on(g)) add(g);
      // Tournaments: also undecided playoff games in the same division within
      // a few hours of now ("1st Place", "Winner of Game 207"…), so semis and finals get
      // their teams as soon as the tournament posts them, whatever the wording.
      if (mine && g.tournament) {
        const pt = !!ptTid(g);
        for (const x of state.tourGames.get(g.tournament.aid) || []) {
          if (x.completed || x.cancelled) continue;
          if (pt ? x.ptDivision !== g.ptDivision : x.baseDivision !== g.baseDivision) continue;
          const open = pt ? !x.home.ptId || !x.away.ptId : isSlotName(x.home.name) || isSlotName(x.away.name);
          if (open && Math.abs(x.start.getTime() - t) <= LIVE_AFTER_MS) add(x);
        }
      }
      if (g.completed) continue;
      if (g.bracket && bracketTeams(g).some((x) => state.tracked.has(x.id))) {
        for (const x of g.bracket.slots) if (!x.semi.completed && !x.semi.cancelled && on(x.semi)) add(x.semi);
        // the final itself, from a few hours before, to pick up its teams as soon as RAMP lists them
        if (g.start.getTime() - t <= LIVE_AFTER_MS && g.start.getTime() >= t - LIVE_AFTER_MS) add(g);
      }
    }
    return [...out];
  }
  // Layer the helper's answers over the games. Returns true when it filled in
  // playoff teams (the bracket then needs working out again).
  function applyLive() {
    const known = new Map();
    for (const g of state.games) for (const t of [g.home, g.away]) if (t.id && !isSlotName(t.name) && !known.has(t.name)) known.set(t.name, t);
    let teamsChanged = false;
    for (const g of state.games) {
      g.liveScore = null;
      const k = liveKey(g);
      const d = k && live.data.get(k);
      if (!d || g.completed || g.cancelled) continue;
      if (d.pt) {
        // Planitournoi posts final results and fills in playoff teams.
        for (const side of ['home', 'away']) {
          const x = d[side];
          if (g[side].ptId || !x || !x.id) continue;
          g[side] = { id: `pt:${x.id}`, ptId: `pt:${x.id}`, ptName: x.name, division: g.ptDivision, name: x.name, score: null };
          teamsChanged = true;
        }
        if (d.score) { g.home.score = d.score.home; g.away.score = d.score.away; g.completed = true; }
        continue;
      }
      if (d.teams) {
        for (const side of ['home', 'away']) {
          const name = d.teams[side] && cleanName(d.teams[side]);
          if (!name || isSlotName(name) || !isSlotName(g[side].name)) continue;
          const t = known.get(name);
          g[side] = { ...g[side], name, id: t ? t.id : null, logoName: t ? t.logoName : null, logoLeague: t ? t.logoLeague : null };
          teamsChanged = true;
        }
      }
      if (d.score) {
        // RAMP sometimes lists home/away differently from the calendar: match by name.
        const swapped = d.teams && cleanName(d.teams.home || '') === g.away.name && cleanName(d.teams.away || '') === g.home.name;
        const home = swapped ? d.score.away : d.score.home, away = swapped ? d.score.home : d.score.away;
        // The game page says Final: the official result, before the calendar has it.
        if (d.final) { g.home.score = home; g.away.score = away; g.completed = true; g.liveScore = null; teamsChanged = true; }  // brackets may move on
        else g.liveScore = { home, away, asOf: new Date(d.asOf) };
      }
    }
    return teamsChanged;
  }
  async function pollLive() {
    if (FIXTURE || live.busy || document.visibilityState !== 'visible' || Date.now() < live.pausedUntil) return;
    const keys = liveWanted();
    if (!keys.length) return;
    live.busy = true;
    try {
      const ramp = keys.filter((k) => !k.startsWith('pt:'));
      for (let i = 0; i < ramp.length; i += LIVE_MAX) {
        const res = await fetch(`${LIVE_URL}/games?g=${ramp.slice(i, i + LIVE_MAX).join(',')}`, { signal: AbortSignal.timeout(LIVE_TIMEOUT_MS) });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const j = await res.json();
        for (const [k, v] of Object.entries(j.games || {})) {
          if (v && !v.error && v.asOf) live.data.set(k, { score: v.score || null, teams: v.teams || null, final: !!v.final, asOf: v.asOf });
        }
      }
      // Quebec tournaments: one request per tournament.
      const byTour = new Map();
      for (const k of keys.filter((x) => x.startsWith('pt:'))) {
        const [, tid, num] = k.split(':');
        if (!byTour.has(tid)) byTour.set(tid, []);
        byTour.get(tid).push(num);
      }
      for (const [tid, nums] of byTour) {
        const res = await fetch(`${LIVE_URL}/pt/${tid}?g=${nums.slice(0, 20).join(',')}`, { signal: AbortSignal.timeout(LIVE_TIMEOUT_MS + 4000) });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const j = await res.json();
        for (const [num, v] of Object.entries(j.games || {})) {
          if (v && !v.error) live.data.set(`pt:${tid}:${num}`, { pt: true, home: v.home, away: v.away, score: v.score || null, asOf: j.asOf });
        }
      }
      for (const [k, v] of live.data) if (Date.now() - new Date(v.asOf) > LIVE_AFTER_MS) live.data.delete(k);
      if (applyLive()) { resolvePtTeams(); computeBrackets(state.games); }
      render();
    } catch {
      live.pausedUntil = Date.now() + LIVE_PAUSE_MS;  // helper down or slow: GitHub data only for a while
    } finally {
      live.busy = false;
    }
  }

  // --- tournaments ---
  function tournamentWindow(t) {
    const today = now(); today.setHours(0, 0, 0, 0);
    const start = parseLocal(t.start), end = parseLocal(t.end);
    return {
      active: end >= new Date(today - LOOKBACK_DAYS * DAY) && start <= new Date(today.getTime() + LOOKAHEAD_DAYS * DAY),
      live: today >= start && today <= end,
      start, end,
    };
  }

  // Tournament details carried on each game. Options in tournaments.json:
  //   feed: "league"  — set up in RAMP as a league (games come from the league feed)
  //   matchTeams: true — teams registered outside Ringette Ontario (other IDs):
  //                      match them to followed teams by club, age and level
  //   site: the tournament's own RAMP site, for box score and standings links
  //   tz: the rinks' time zone if not Ottawa's (e.g. "America/Moncton" for New Brunswick)
  const tourSource = (t) => ({ aid: t.aid, name: t.name, short: t.short, matchTeams: !!t.matchTeams, site: t.site || null, tz: t.tz || HOME_TZ, url: t.url || null });
  // The tournament's own page: a url in tournaments.json if given, else its own
  // RAMP site, its Planitournoi page, or its full schedule on Ringette Ontario.
  function tournamentUrl(t) {
    if (!t) return null;
    if (t.url) return t.url;
    if (t.site) return `${t.site}/`;
    if (t.source === 'pt' || String(t.aid).startsWith('pt')) return null;
    return `https://www.ringetteontario.com/portal/${t.aid}/0/0/masterschedule`;
  }
  // NCRRL, GAARA and RAMP tournaments all come from ramp.json (see
  // scripts/fetch-ramp.mjs). In test mode (?fixture=1) the same shape is built
  // from the sample files in test/.
  async function getRampData() {
    if (!FIXTURE) return getJSON('ramp.json');
    const [ncrrl, gaara, tours] = await Promise.all(['fixture.json', 'fixture-gaara.json', 'fixture-tournaments.json'].map((f) => getJSON(f)));
    const tournaments = {};
    for (const [aid, games] of Object.entries(tours.games || {})) tournaments[aid] = { aid: +aid, games };
    return { updatedAt: new Date().toISOString(), leagues: { ncrrl: { games: ncrrl }, gaara: { games: gaara } }, tournaments };
  }
  function applyRamp(data) {
    for (const l of LEAGUES) {
      if (l.type !== 'ramp') continue;
      const lg = data.leagues && data.leagues[l.key];
      if (lg && lg.games) state.leagueGames.set(l.key, normalize(lg.games, null, l));
    }
    // RAMP tournaments (keyed by their RAMP ID; Planitournoi ones are "pt…").
    for (const k of [...state.tourGames.keys()]) if (!String(k).startsWith('pt')) state.tourGames.delete(k);
    for (const t of state.tournaments) {
      const tg = data.tournaments && data.tournaments[t.aid];
      if (tg && tg.games && tg.games.length && tournamentWindow(t).active) state.tourGames.set(t.aid, normalize(tg.games, tourSource(t)));
    }
    state.rampUpdatedAt = data.updatedAt ? new Date(data.updatedAt) : null;
  }
  // Saved data from the old RAMP feed (before Oct 2026) isn't used any more.
  function dropOldCaches() {
    try {
      for (const k of Object.keys(localStorage)) {
        if (/^rt\.(cache(\.\d+)?|season(\.\d+)?|t\.\d+)$/.test(k)) localStorage.removeItem(k);
      }
    } catch {}
  }

  // ---------- club logos ----------
  // logos/logos.json lists each club's logo (linked live from the club's or
  // league's site) and which team names it belongs to.
  let logoClubs = [];
  const logoCache = new Map();
  async function loadLogos() {
    try { logoClubs = (await getJSON('logos/logos.json')).clubs || []; } catch { logoClubs = []; }
    logoCache.clear();
  }
  function logoFor(name, league) {
    const k = `${league ? league.key : ''}|${name}`;
    if (logoCache.has(k)) return logoCache.get(k);
    let hit = null;
    if (league && league.key === 'gaara') hit = logoClubs.find((c) => c.league === 'gaara');
    else if (league && league.key === 'lerq') hit = logoClubs.find((c) => (c.lerqNames || []).includes(name));
    else {
      // Longest matching prefix wins ("West Ottawa Wild" before "Ottawa…").
      const n = String(name).toLowerCase();
      let best = 0;
      for (const c of logoClubs) for (const p of c.prefixes || []) {
        const q = p.toLowerCase();
        if (q.length > best && (n === q || n.startsWith(q + ' ') || n.startsWith(q + '-'))) { best = q.length; hit = c; }
      }
    }
    const url = hit ? hit.url : null;
    logoCache.set(k, url);
    return url;
  }
  const logoImg = (url) => url
    ? `<span class="logo" aria-hidden="true"><img src="${esc(url)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer" onerror="this.parentNode.remove()"></span>`
    : '';

  async function loadTournamentList() {
    try {
      const j = await getJSON(FIXTURE ? 'fixture-tournaments.json' : 'tournaments.json');
      state.tournaments = j.tournaments || [];
    } catch { /* offline and not cached by the service worker yet */ }
  }

  // practices.json is downloaded only while the setting is on.
  function applyPractices(data) {
    state.practices = normalizePractices(data);
    state.practicesUpdatedAt = data && data.updatedAt ? new Date(data.updatedAt) : null;
  }
  async function loadPractices(force = false) {
    if (!state.showPractices) return;
    const cached = readJSON(LS.practices, null);
    if (!force && cached && Date.now() - cached.fetchedAt < 30 * 60000) return;
    try {
      const data = await getJSON(FIXTURE ? 'fixture-practices.json' : 'practices.json');
      writeJSON(LS.practices, { fetchedAt: Date.now(), data });
      applyPractices(data);
    } catch { /* offline, or no practices.json yet: keep what we have */ }
  }

  let firstLoad = true;
  async function load({ force = false } = {}) {
    if (firstLoad) {
      firstLoad = false;
      dropOldCaches();
      const lerq = LEAGUES.find((l) => l.type === 'lerq');
      const lerqCached = readJSON(lerq.cacheKey, null);
      if (lerqCached && lerqCached.data) {
        state.leagueGames.set(lerq.key, normalizeLerq(lerqCached.data, lerq));
        state.lerqUpdatedAt = lerqCached.data.updatedAt ? new Date(lerqCached.data.updatedAt) : null;
      }
      await loadTournamentList();
      await loadLogos();
      const ramp = readJSON(LS.ramp, null);
      if (ramp && ramp.data) { applyRamp(ramp.data); state.fetchedAt = new Date(ramp.fetchedAt); }
      const pt = readJSON(LS.pt, null);
      if (pt && pt.data) applyPt(pt.data);
      const pr = state.showPractices ? readJSON(LS.practices, null) : null;
      if (pr && pr.data) applyPractices(pr.data);
      rebuild();
      render();
    }

    setBusy(true);
    const problems = [];
    // Each file comes from the app's own site and is refreshed by a GitHub job;
    // checking it is cheap, so look every few minutes (or now, on refresh).
    const due = (cached, minutes) => force || !cached || Date.now() - cached.fetchedAt > minutes * 60000;
    try {
      // NCRRL, GAARA and RAMP tournaments.
      const rampCached = readJSON(LS.ramp, null);
      if (due(rampCached, 5)) {
        try {
          const data = await getRampData();
          writeJSON(LS.ramp, { fetchedAt: Date.now(), data });
          applyRamp(data);
          state.fetchedAt = new Date();
        } catch (err) { problems.push(err); }
      }

      // LERQ (quebec.json).
      const lerq = LEAGUES.find((l) => l.type === 'lerq');
      const lerqCached = readJSON(lerq.cacheKey, null);
      if (due(lerqCached, 10)) {
        try {
          const data = await getJSON(FIXTURE ? lerq.fixture : 'quebec.json');
          writeJSON(lerq.cacheKey, { fetchedAt: Date.now(), data });
          state.leagueGames.set(lerq.key, normalizeLerq(data, lerq));
          state.lerqUpdatedAt = data.updatedAt ? new Date(data.updatedAt) : null;
        } catch (err) {
          // No quebec.json yet (the GitHub job hasn't run) isn't an error worth showing.
          if (!/HTTP 404/.test(err.message)) problems.push(err);
        }
      }

      // Quebec tournaments (planitournoi.json).
      const ptCached = readJSON(LS.pt, null);
      if (due(ptCached, 10)) {
        try {
          const data = await getJSON(FIXTURE ? 'fixture-planitournoi.json' : 'planitournoi.json');
          writeJSON(LS.pt, { fetchedAt: Date.now(), data });
          applyPt(data);
        } catch (err) {
          if (!/HTTP 404/.test(err.message)) problems.push(err);
        }
      }

      await loadPractices(force);

      rebuild();
      if (problems.length) {
        setStatus(state.games.length && state.fetchedAt
          ? `Offline — showing schedule from ${fmtAgo(state.fetchedAt)}.`
          : `Couldn't load the schedule (${problems[0].message}). Check your connection and tap refresh.`, true);
      } else setStatus();
    } finally {
      setBusy(false);
      render();
    }
  }

  // ---------- UI ----------
  const $ = (sel) => document.querySelector(sel);
  const main = $('#main');

  function fmtAgo(d) {
    if (!d) return 'never';
    const min = Math.round((Date.now() - d) / 60000);
    if (min < 1) return 'just now';
    if (min < 60) return `${min} min ago`;
    const h = Math.round(min / 60);
    if (h < 24) return `${h} h ago`;
    return d.toLocaleDateString('en-CA', { month: 'short', day: 'numeric' });
  }
  function setStatus(msg, isError = false) {
    const el = $('#status');
    el.classList.toggle('error', isError);
    if (msg) { el.textContent = msg; return; }
    const nT = [...state.tourGames.keys()].filter((aid) => {
      const t = state.tournaments.find((x) => x.aid === aid);
      return t && tournamentWindow(t).active;
    }).length;
    const games = state.league.length + [...state.tourGames.values()].reduce((n, g) => n + g.length, 0);
    el.textContent = state.fetchedAt ? `Updated ${fmtAgo(state.fetchedAt)} · ${games} games` : '';
  }
  function setBusy(b) { $('#refreshBtn').classList.toggle('spinning', b); }

  // Official standings for the team's division: the league's own site for
  // league games, the tournament's for tournament games. Tiebreakers are theirs.
  function standingsUrl(t, g) {
    if (!t.id) return null; // playoff slot ("Winner of game 1930")
    const tour = g.tournament;
    if (tour && tour.source === 'pt') return tour.standings[g.ptDivision] || tour.standingsAll || null;
    if (g.league && g.league.key === 'lerq') return g.lerqLeague ? `https://membres.ringuette-quebec.qc.ca/classements_web.asp?ligues_id=${g.lerqLeague}&button1=+Classement+` : null;
    const did = t.did || g.did;
    if (!did) return null;
    if (tour) return tour.site ? `${tour.site}/division/0/${did}/standings` : `https://www.ringetteontario.com/portal/${tour.aid}/0/${did}/standings`;
    return g.league && g.league.site ? `${g.league.site}/division/0/${did}/standings` : null;
  }
  function teamLine(t, g, side) {
    const mine = state.tracked.has(t.id);
    const which = t === g.home ? 'home' : t === g.away ? 'away' : null;
    const score = g.liveScore && which ? g.liveScore[which] : t.score;
    const showScore = g.completed || (score !== null && score !== undefined && g.start < now());
    return `<div class="team${mine ? ' mine' : ''}">
      <span class="name"><span class="ha">${side}</span>${state.favs.has(t.id) ? '<span class="fav-star" aria-label="Favourite">★</span>' : ''}${logoImg(logoFor(t.logoName || t.name, t.logoLeague || g.league))}${(() => {
        const url = standingsUrl(t, g);
        return url ? `<a class="team-link" href="${esc(url)}" target="_blank" rel="noopener" title="Standings">${esc(t.name)}<span class="sr-only"> — standings (opens the ${g.tournament ? 'tournament' : 'league'}'s site)</span></a>` : esc(t.name);
      })()}</span>
      ${showScore && score != null ? `<span class="score">${score}</span>` : ''}
    </div>`;
  }

  // Who's on the ice, for before/after, "Also here" and the rink card: a game's
  // teams, or a practice's team(s) with a Practice label.
  function whoOnIce(x) {
    if (x.practice) {
      return `<span class="chip practice">Practice</span> <span class="ice-teams">${x.teams.map((t) => esc(t.name)).join(' + ')}</span>`;
    }
    return `<span class="ice-teams">${esc(x.away.name)} @ ${esc(x.home.name)}</span>
        <span class="muted small"> · ${esc(x.division)}${x.tournament ? ` · ${esc(x.tournament.short)}` : ''}</span>`;
  }

  function iceRow(label, other, g, which) {
    if (!other) {
      return `<div class="ice-row"><span class="ice-label">${label}</span>
        <span class="ice-none">No ${state.showPractices ? 'game or practice' : 'game'} listed ${which === 'before' ? 'before' : 'after'} ${padUnknown(g) ? 'in this building' : 'on this ice'}</span></div>`;
    }
    const sameBuilding = other.rinkId !== g.rinkId;
    const otherPad = buildingOf(other.arena).pad;
    const where = sameBuilding
      ? `<br><span class="ice-where">${padUnknown(g)
          ? `Same building${otherPad ? `, ${esc(otherPad)}` : ''} · this ${g.practice ? 'practice' : 'game'}’s pad isn’t listed`
          : 'Same building · its pad isn’t listed'}</span>`
      : '';
    const gap = which === 'before' ? g.start - other.end : other.start - g.end;
    const tracked = isTracked(other);
    const fav = isFav(other);
    const tag = fav ? '<span class="chip fav">★ Favourite</span>' : tracked ? '<span class="chip">Following</span>' : '';
    return `<div class="ice-row${tracked ? ' tracked' : ''}">
      <span class="ice-label">${label}</span>
      <span>
        <span class="ice-when">${fmtRange(other)}</span>
        <span class="ice-gap"> · ${fmtGap(gap)}</span>${tag}<br>
        ${whoOnIce(other)}${where}
      </span>
    </div>`;
  }

  // "Also here": what's on the building's other pads during this game.
  function alsoRow(g) {
    const list = alsoInBuilding(g);
    if (!list.length) return '';
    const MAX = 4;
    const item = (x) => {
      const fav = isFav(x), tracked = isTracked(x);
      const tag = fav ? '<span class="chip fav">★ Favourite</span>' : tracked ? '<span class="chip">Following</span>' : '';
      const pad = buildingOf(x.arena).pad || 'Other pad';
      return `<div class="also${tracked ? ' tracked' : ''}">
        <span class="ice-when">${esc(pad)}</span><span class="ice-gap"> · ${fmtRange(x)}</span>${tag}<br>
        ${whoOnIce(x)}
      </div>`;
    };
    const more = list.length - MAX;
    return `<div class="ice-row also-row">
      <span class="ice-label">Also here</span>
      <span>${list.slice(0, MAX).map(item).join('')}${more > 0 ? `<div class="muted small">+ ${more} more in ${esc(buildingOf(g.arena).name)}</div>` : ''}</span>
    </div>`;
  }

  // Box score: RAMP's game page on the league's or tournament's own site
  // (/division/0/{division}/game/view/{game}), Planitournoi's game sheet, or
  // Ringuette Québec's game page.
  function boxScoreUrl(g) {
    if (g.tournament && g.tournament.source === 'pt') {
      return g.gameId ? `https://www.planitournoi.com/game_result.php?pdf=1&lang=fr&game_id=${g.gameId}&public&from=public&sheet=match` : null;
    }
    if (g.league && g.league.key === 'lerq') {
      return g.detailId ? `https://membres.ringuette-quebec.qc.ca/resultats_web.asp?cedules_id=${g.detailId}` : null;
    }
    const site = g.tournament ? (g.tournament.site || 'https://www.ringetteontario.com') : (g.league && g.league.site) || 'https://www.ncrrl.com';
    return g.did ? `${site}/division/0/${g.did}/game/view/${g.id}` : null;
  }

  // RAMP's game page before the game: both teams' records, wins, losses and
  // goals for/against per game (the same page shows the box score afterwards).
  function previewUrl(g) {
    if ((g.tournament && g.tournament.source === 'pt') || (g.league && g.league.key === 'lerq')) return null;
    return boxScoreUrl(g);
  }

  function mapsLink(arena) {
    return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(arena)}`;
  }

  // ---------- bracket cards ----------
  const shortTeam = (n) => { const i = String(n).lastIndexOf(' - '); return i > 0 ? n.slice(i + 3) : n; };
  const joinOr = (xs) => xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} or ${xs[xs.length - 1]}`;
  function semiLabel(slot, slots) {
    const t = (x) => fmtTime(x.semi.start).replace(/ [AP]M$/, '');
    const unique = new Set(slots.map(t)).size === slots.length;
    return unique ? `the ${t(slot)} semi` : `the ${shortTeam(slot.semi.away.name)} vs ${shortTeam(slot.semi.home.name)} semi`;
  }
  function bracketTag(g, result) {
    if (result || !g.bracket) return '';
    const open = g.bracket.slots.filter((x) => !x.team);
    return open.length ? '' : ' <span class="from-bracket">From bracket</span>';
  }
  // A final or bronze game still waiting for its semi results, seen by someone
  // following one or more of the teams that could be in it: one card, worded
  // for how many of their teams are certain or possible.
  function bracketView(g) {
    const b = g.bracket;
    const mine = (t) => state.tracked.has(t.id);
    const win = b.kind === 'winner';
    const what = g.round === 'Final' ? 'final' : 'bronze game';
    const certain = b.slots.filter((x) => x.options.every(mine)).length + [g.home, g.away].filter((t, i) => !b.open.includes(i ? 'away' : 'home') && mine(t)).length;
    const undecided = b.slots.filter((x) => !x.team);
    const nameLine = (t) => (mine(t) ? `<b>${esc(t.name)}</b>` : esc(t.name));
    const rows = [];
    for (const side of ['away', 'home']) {
      if (!b.open.includes(side)) rows.push(teamLine(g[side], g, side.toUpperCase()));
    }
    for (const x of b.slots) {
      if (x.team) { rows.push(teamLine(x.team, g, 'TEAM')); continue; }
      const anyMine = x.options.some(mine);
      rows.push(`<div class="team slot${anyMine ? ' mine' : ''}"><span class="name"><span class="ha">TEAM</span>${win ? 'Winner' : 'Loser'} of ${esc(semiLabel(x, b.slots))}
        <span class="who">${x.options.map(nameLine).join(' or ')}</span></span></div>`);
    }
    if (!undecided.length) {
      return { possible: false, ifLine: '', rows: rows.join(''),
        note: `Teams from the semi-final scores. RAMP hasn't updated the ${what} yet${b.open.length > 1 ? ', so home and away aren\u2019t known' : ''}.` };
    }
    if (certain) {
      const total = b.slots.length + (2 - b.open.length);
      return { possible: false,
        ifLine: certain >= 2 && certain === total ? `Two of your teams will play in this ${what}` : `One of your teams will be in this ${what}`,
        rows: rows.join(''),
        note: `From the bracket.${certain === 1 && undecided.some((x) => x.options.some(mine) && !x.options.every(mine)) ? ' Could be two of yours.' : ''} Names fill in as each semi ends.` };
    }
    const hopefuls = undecided.flatMap((x) => x.options.filter(mine).map((t) => ({ t, x })));
    const ifLine = hopefuls.length === 1
      ? `If ${shortTeam(hopefuls[0].t.name)} ${win ? 'wins' : 'loses'} ${semiLabel(hopefuls[0].x, b.slots)}`
      : `If ${joinOr(hopefuls.map((h) => shortTeam(h.t.name)))} ${win ? 'wins' : 'loses'} their semi`;
    return { possible: true, ifLine, rows: rows.join(''),
      note: hopefuls.length === 1 ? `From the bracket. Disappears if ${shortTeam(hopefuls[0].t.name)} ${win ? 'loses' : 'wins'}.` : 'From the bracket. Updates as the semis finish.' };
  }

  // Results: a Champions (or Finalists) banner above a finished final that a
  // followed team played in.
  function finalBanners(g) {
    if (g.round !== 'Final' || !g.completed || g.home.score == null || g.away.score == null || g.home.score === g.away.score) return '';
    const homeWon = g.home.score > g.away.score;
    const w = homeWon ? g.home : g.away, l = homeWon ? g.away : g.home;
    const ws = Math.max(g.home.score, g.away.score), ls = Math.min(g.home.score, g.away.score);
    const where = `${g.tournament ? esc(g.tournament.name) : esc(g.league ? g.league.name : '')} · ${esc(g.division)}`;
    const out = [];
    if (state.tracked.has(w.id)) out.push(`<div class="champ-banner" role="note">
      <svg class="champ-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0V4z"/><path d="M17 5h3v2a3 3 0 0 1-3 3M7 5H4v2a3 3 0 0 0 3 3"/></svg>
      <div class="kicker">${where}</div><div class="big">Champions</div>
      <span class="champ-team">${esc(w.name)}</span><div class="champ-score">Won the final ${ws}–${ls} vs ${esc(l.name)}</div></div>`);
    if (state.tracked.has(l.id)) out.push(`<div class="champ-banner silver" role="note">
      <svg class="champ-icon" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="9" r="6"/><path d="M8.5 14 7 22l5-3 5 3-1.5-8"/></svg>
      <div class="kicker">${where}</div><div class="big">Finalists</div>
      <span class="champ-team">${esc(l.name)}</span><div class="champ-score">Lost the final ${ls}–${ws} vs ${esc(w.name)}</div></div>`);
    return out.join('');
  }

  // A score that isn't the official final yet: from the helper (with its time)
  // or from the GitHub job's last run while the game was on.
  function liveTag(g, result) {
    if (g.completed || g.cancelled || g.start > now()) return '';
    const asOf = g.liveScore ? g.liveScore.asOf : (g.home.score != null && g.away.score != null ? state.rampUpdatedAt : null);
    if (!asOf) return '';
    const when = fmtTime(asOf);
    return result
      ? `<div class="live-tag done">Not final yet · score as of ${esc(when)}</div>`
      : `<div class="live-tag"><span class="live-dot" aria-hidden="true"></span>Live · as of ${esc(when)}</div>`;
  }

  function gameCard(g, { showIce = true, result = false } = {}) {
    const { before, after } = iceNeighbours(g);
    const br = !result && g.bracket ? bracketView(g) : null;
    return `<article class="card${g.tournament ? ' tourney' : ''}${br && br.possible ? ' possible' : ''}">
      ${br && br.possible ? '<div class="possible-tag">Possible game</div>' : ''}
      ${g.tournament ? `<div class="tourney-tag">Tournament · ${(() => {
        const url = tournamentUrl(g.tournament);
        return url ? `<a class="tourney-link" href="${esc(url)}" target="_blank" rel="noopener">${esc(g.tournament.name)}<span class="sr-only"> — tournament website</span></a>` : esc(g.tournament.name);
      })()}${g.type || g.round ? ` · ${esc(g.type || g.round)}` : ''}${bracketTag(g, result)}</div>` : ''}
      <div class="card-top">
        <span class="time">${fmtRange(g, ' – ', true)}</span>
        <span class="div-tag">${esc(g.division)}</span>
      </div>
      <div class="place">
        <button class="arena" data-game="${g.key}">${esc(g.arena)}</button>
        <a class="maplink" href="${mapsLink(g.arena)}" target="_blank" rel="noopener">Map</a>
      </div>
      ${br ? `${br.ifLine ? `<div class="if-line">${esc(br.ifLine)}</div>` : ''}<div class="matchup">${br.rows}</div>
      <div class="bracket-note">${esc(br.note)}</div>` : `<div class="matchup">
        ${teamLine(g.away, g, 'AWAY')}
        ${teamLine(g.home, g, 'HOME')}
      </div>`}
      ${g.cancelled ? '<div class="note">Cancelled</div>' : ''}
      ${liveTag(g, result)}
      ${result && !g.cancelled && g.home.score == null && !g.liveScore ? '<div class="pending">Score not posted yet</div>' : ''}
      ${result && g.completed && boxScoreUrl(g) ? `<a class="boxscore" href="${esc(boxScoreUrl(g))}" target="_blank" rel="noopener">Box score <span aria-hidden="true">›</span><span class="sr-only"> — goals, assists and penalties (opens the league's site)</span></a>` : ''}
      ${!result && !g.cancelled && previewUrl(g) ? `<a class="boxscore" href="${esc(previewUrl(g))}" target="_blank" rel="noopener">Game preview <span aria-hidden="true">›</span><span class="sr-only"> — both teams' records (opens the ${g.tournament ? 'tournament' : 'league'}'s site)</span></a>` : ''}
      ${g.notes ? `<div class="note">${esc(g.notes)}</div>` : ''}
      ${showIce && !g.cancelled ? `<div class="ice">
        ${iceRow('Before', before, g, 'before')}
        ${iceRow('After', after, g, 'after')}
        ${alsoRow(g)}
      </div>` : ''}
    </article>`;
  }

  // Practices on the same ice at the same time: other teams sharing it.
  function iceSharers(p) {
    const mine = (t) => t.id && state.favs.has(t.id);
    const names = p.teams.filter((t) => !mine(t)).map((t) => t.name);
    for (const x of state.byIce.get(`${p.rinkId}|${dayKey(p.start)}`) || []) {
      if (x === p || !x.practice || !(x.start < p.end && x.end > p.start)) continue;
      for (const t of x.teams) if (!mine(t) && !names.includes(t.name)) names.push(t.name);
    }
    return names;
  }

  function practiceCard(p) {
    const { before, after } = iceNeighbours(p);
    const mine = p.teams.filter((t) => t.id && state.favs.has(t.id));
    const shown = mine.length ? mine : p.teams;
    const sharers = p.offIce ? [] : iceSharers(p);
    // The club's note names who it shares with ("Shared with U12A - Mackey",
    // "shared ice with Nepean Ravens U19B - Dawley", "Shared FUN3 Dryden").
    const noteWith = /^(?:practice\s+)?shared\b\s*(?:practice|ice)?\s*(?:with\b|:)?\s*(\S.*)$/i.exec(p.note);
    if (!sharers.length && noteWith && !/^(other|another)\b/i.test(noteWith[1])) {
      // Not the team itself ("Practice Shared: Ottawa Ice - U19B - Lannon, Ottawa Ice - U16C - Nelson").
      const own = new Set(mine.map((t) => t.name.toLowerCase().replace(/[^a-z0-9]/g, '')));
      sharers.push(...noteWith[1].split(/\s*,\s*/).filter((n) => n && !own.has(n.toLowerCase().replace(/[^a-z0-9]/g, ''))));
    }
    const full = /\bfull\b|pleine/i.test(p.note);
    const iceLine = sharers.length
      ? `<div class="ice-share"><span aria-hidden="true">⇄</span> Shared ice · ${esc(sharers.join(', '))}</div>`
      : full ? '<div class="ice-share"><span aria-hidden="true">▢</span> Full ice</div>' : '';
    // The club's own note, unless the line above already says it.
    const justFull = /^\s*full[- ]ice( practice)?\.?\s*$/i.test(p.note);
    const note = p.note && !justFull && !noteWith ? `<div class="practice-note">${esc(p.note)}</div>` : '';
    return `<article class="card practice">
      <div class="card-top">
        <span class="time">${fmtRange(p, ' – ', true)}</span>
        <span class="practice-tag">${p.offIce ? 'Practice · off ice' : 'Practice'}</span>
      </div>
      <div class="place">
        <button class="arena" data-game="${esc(p.key)}">${esc(p.arena)}</button>
        <a class="maplink" href="${mapsLink(p.arena)}" target="_blank" rel="noopener">Map</a>
      </div>
      <div class="practice-team">${shown.map((t) => `<div class="team mine"><span class="name">${state.favs.has(t.id) ? '<span class="fav-star" aria-label="Favourite">★</span>' : ''}${logoImg(logoFor(t.name, null))}${esc(t.name)}</span></div>`).join('')}</div>
      ${iceLine}${note}
      ${p.offIce ? '' : `<div class="ice">
        ${iceRow('Before', before, p, 'before')}
        ${iceRow('After', after, p, 'after')}
        ${alsoRow(p)}
      </div>`}
    </article>`;
  }

  function groupByDay(games) {
    const out = [];
    let cur = null;
    for (const g of games) {
      const k = dayKey(g.start);
      if (!cur || cur.key !== k) { cur = { key: k, date: g.start, games: [] }; out.push(cur); }
      cur.games.push(g);
    }
    return out;
  }

  function renderSchedule(mode) {
    if (!state.tracked.size) {
      main.innerHTML = `<div class="empty">
        <h2>Pick the teams you follow</h2>
        <p>Choose one or more teams and their games will show up here: times, rinks, scores as they come in, and who's on the same ice right before and after.</p>
        <button class="btn" data-goto="teams">Choose teams</button>
        <p class="covers">Covers the NCRRL and GAARA leagues, the LERQ (Quebec AA league), Ringette Ontario tournaments, Quebec tournaments on Planitournoi and the Fredericton Early Bird tournament. Free, no account, no ads, no tracking.</p>
      </div>`;
      return;
    }
    if (!state.games.length) { main.innerHTML = `<div class="empty"><p>Loading schedule…</p></div>`; return; }

    // A game moves from Upcoming to Results 1.5 hours after it starts,
    // whether or not its score has been posted yet.
    const t0 = now().getTime();
    const done = (g) => g.start.getTime() + RESULTS_AFTER_MIN * 60000 <= t0;
    let games = state.games.filter(isTracked);
    games = mode === 'upcoming' ? games.filter((g) => !done(g)) : games.filter(done).reverse();
    // Practices of favourite teams (Settings), in Upcoming only, until they end.
    if (mode === 'upcoming' && state.showPractices) {
      const pr = state.practices.filter((p) => isFav(p) && p.end.getTime() > t0);
      if (pr.length) games = [...games, ...pr].sort((a, b) => a.start - b.start || a.arena.localeCompare(b.arena));
    }

    // Upcoming can be filtered to favourites with the ★ Favourites button in the
    // status line (remembered); Results always shows everything.
    const bar = '';
    if (mode === 'upcoming') {
      const onlyFav = state.upFilter === 'fav';
      if (onlyFav) {
        if (!state.favs.size) {
          main.innerHTML = `${bar}<div class="empty"><h2>No favourites yet</h2>
            <p>Tap the ☆ next to a team in the Teams tab to make it a favourite.</p>
            <button class="btn" data-goto="teams">Choose favourites</button></div>`;
          return;
        }
        games = games.filter(isFav);
        if (!games.length) {
          main.innerHTML = `${bar}<div class="empty"><h2>No upcoming games for your favourites</h2>
            <p>Tap ★ Favourites again to see games for all the teams you follow.</p></div>`;
          return;
        }
      }
    }

    if (!games.length) {
      main.innerHTML = `${bar}<div class="empty"><h2>${mode === 'upcoming' ? 'No upcoming games posted' : 'No results yet'}</h2>
        <p>${mode === 'upcoming' ? 'NCRRL publishes the schedule a couple of weeks at a time, and tournaments usually post theirs a week or two before the event — check back after the next posting.' : 'Scores show up here once games are played.'}</p></div>`;
      return;
    }

    main.innerHTML = bar + groupByDay(games).map((d) => {
      const rel = relDay(d.date);
      return `<h2 class="day">${esc(fmtDay(d.date))}${rel ? `<span class="rel">${rel}</span>` : ''}</h2>
        ${d.games.map((g) => g.practice ? practiceCard(g) : (mode === 'results' ? finalBanners(g) : '') + gameCard(g, { showIce: mode === 'upcoming', result: mode === 'results' })).join('')}`;
    }).join('');
  }

  function divisionSortKey(d) {
    const m = /U(\d+)(AA|A|B|C)?/.exec(d);
    if (/FUN/i.test(d)) return `0-${d}`;
    if (!m) return `9-${d}`;
    const tier = { AA: 0, A: 1, B: 2, C: 3 }[m[2]] ?? 4;
    return `1-${m[1].padStart(2, '0')}-${tier}`;
  }

  function quebecTournamentSummary() {
    const list = state.ptTournaments.filter((t) => tournamentWindow(t).active);
    const line = (t) => {
      const w = tournamentWindow(t);
      return `<li><strong>${esc(t.name)}</strong> · ${fmtShortDate(w.start)}${+w.end !== +w.start ? `–${fmtShortDate(w.end)}` : ''} · <span class="muted">${t.n} games</span></li>`;
    };
    return `<h3 class="settings-sub">Quebec tournaments</h3>
      <p class="muted small">Copied from Planitournoi every hour for tournaments in the next month that have Ottawa-area teams. Teams are matched to the ones you follow by club, age and level.</p>
      ${list.length ? `<ul class="tlist">${list.map(line).join('')}</ul>` : '<p class="small">None in the next month.</p>'}`;
  }

  function tournamentSummary() {
    if (!state.tournaments.length) return quebecTournamentSummary();
    const today = now(); today.setHours(0, 0, 0, 0);
    const upcoming = state.tournaments
      .map((t) => ({ t, w: tournamentWindow(t) }))
      .filter(({ w }) => w.end >= today)
      .sort((a, b) => a.w.start - b.w.start);
    const active = upcoming.filter(({ w }) => w.active);
    const next = upcoming.filter(({ w }) => !w.active).slice(0, 3);
    const line = ({ t, w }) => {
      const n = (state.tourGames.get(t.aid) || []).length;
      const status = w.active ? (n ? `${n} games posted` : 'schedule not posted yet') : '';
      return `<li><strong>${esc(t.name)}</strong> · ${fmtShortDate(w.start)}${+w.end !== +w.start ? `–${fmtShortDate(w.end)}` : ''}${t.datesApprox ? ' (approx.)' : ''}${status ? ` · <span class="muted">${status}</span>` : ''}</li>`;
    };
    return `<h3 class="settings-sub">Tournaments</h3>
      <p class="muted small">The app checks Ringette Ontario tournaments (on RAMP) starting in the next month. ${state.tournaments.length} tournaments are on the list.</p>
      ${active.length ? `<ul class="tlist">${active.map(line).join('')}</ul>` : '<p class="small">None in the next month.</p>'}
      ${next.length ? `<p class="muted small">Coming later: ${next.map(({ t, w }) => `${esc(t.short)} (${fmtShortDate(w.start)})`).join(', ')}</p>` : ''}
      ${quebecTournamentSummary()}`;
  }

  function renderTeams() {
    const q = state.teamFilter.trim().toLowerCase();
    const teams = [...state.teams.values()]
      .filter((t) => !state.teamOnlyMine || state.tracked.has(t.id))
      .filter((t) => !q || `${t.name} ${t.division}`.toLowerCase().includes(q));
    const byDiv = new Map();
    for (const t of teams) {
      if (!byDiv.has(t.division)) byDiv.set(t.division, []);
      byDiv.get(t.division).push(t);
    }
    // League order first (NCRRL, then GAARA), then divisions within each league.
    const sortKey = (d) => {
      const t = byDiv.get(d)[0];
      const li = Math.max(0, LEAGUES.indexOf(t.league));
      const order = t.league && t.league.divOrder;
      const within = order ? String(order.indexOf(t.baseDivision) + 100) : divisionSortKey(d);
      return `${li}|${within}`;
    };
    const divs = [...byDiv.keys()].sort((a, b) => sortKey(a).localeCompare(sortKey(b)));

    let lastLeague = null;
    const leagueHeading = (d) => {
      const l = byDiv.get(d)[0].league;
      if (!l || l === lastLeague) return '';
      const first = lastLeague === null;
      lastLeague = l;
      // Only label the extra leagues; NCRRL stays unlabelled at the top.
      return first && l === LEAGUES[0] ? '' : `<h2 class="league-heading">${esc(l.heading || l.name)}</h2>`;
    };

    // Checkbox = follow; star = favourite (starring also follows).
    const row = (t, showDiv = false) => {
      const on = state.tracked.has(t.id);
      const fav = state.favs.has(t.id);
      return `<div class="team-row${on ? ' on' : ''}${fav ? ' fav' : ''}">
        <label class="team-pick">
          <input type="checkbox" data-team="${esc(t.id)}"${on ? ' checked' : ''}>
          ${logoImg(logoFor(t.name, t.league))}<span>${esc(t.name)}${showDiv ? `<span class="muted small"> · ${esc(t.division)}</span>` : ''}</span>
        </label>
        <button class="star" data-star="${esc(t.id)}" aria-pressed="${fav}" aria-label="${fav ? 'Remove from favourites' : 'Make favourite'}">${fav ? '★' : '☆'}</button>
      </div>`;
    };
    const favTeams = [...state.favs].map((id) => state.teams.get(id)).filter(Boolean).sort((a, b) => a.name.localeCompare(b.name));
    const favSection = favTeams.length && !q && !state.teamOnlyMine
      ? `<section class="division fav-section"><h3>★ Favourites</h3>${favTeams.map((t) => row(t, true)).join('')}</section>`
      : '';

    const list = !state.teams.size
      ? '<div class="empty"><p>Loading teams…</p></div>'
      : divs.length
        ? divs.map((d) => `${leagueHeading(d)}<section class="division"><h3>${esc(d)}</h3>
            ${byDiv.get(d).sort((a, b) => a.name.localeCompare(b.name)).map((t) => row(t)).join('')}</section>`).join('')
        : '<div class="empty"><p>No teams match.</p></div>';

    const share = state.tracked.size ? shareUrl() : '';

    main.innerHTML = `
      <input class="search" type="search" id="teamSearch" placeholder="Search teams, clubs or divisions (e.g. Ottawa Ice U14, GAARA)" value="${esc(state.teamFilter)}" autocomplete="off">
      <div class="filters">
        <button id="filterMine" aria-pressed="${state.teamOnlyMine}">Only teams I follow (${state.tracked.size})</button>
      </div>
      <p class="muted small">Tick a team to follow it. Tap ☆ to make it a favourite. Teams appear once they have a game posted this season.</p>
      ${favSection}
      ${list}
      <section class="settings">
        <h3>Settings</h3>
        ${share ? `<div class="row"><button class="btn secondary" id="shareBtn">Share my teams</button>
          <span class="muted small">Sends a link that sets up the same teams and favourites on another phone.</span></div>` : ''}
        <label class="setting-switch"><input type="checkbox" id="practiceToggle"${state.showPractices ? ' checked' : ''}> <span>Show practices for favourite teams</span></label>
        <p class="muted small">From each club's own schedule (West Ottawa, Nepean, Ottawa Ice, GCRA, Metcalfe, Arnprior, Kingston, Upper Ottawa Valley and Gatineau; not every team posts them). Practices also show up in before and after on game cards.${state.showPractices && !state.favs.size ? ' Tap ☆ next to a team to make it a favourite and see its practices.' : ''}${state.showPractices && state.practicesUpdatedAt ? ` Last changed ${esc(fmtAgo(state.practicesUpdatedAt))}.` : ''}</p>
        <p class="muted small">NCRRL, GAARA and RAMP tournament schedules copied from RAMP's calendars ${state.rampUpdatedAt ? `— last changed ${esc(fmtAgo(state.rampUpdatedAt))}` : '— not available yet'}. Checked every 15 minutes on weekends and weekday evenings, hourly otherwise.</p>
        <p class="muted small">While a game you follow is on, its score is checked about once a minute with the app's own live-score helper, which reads the game's RAMP page. Those scores show as “Live · as of …” until the official final is posted. For Quebec tournaments the helper picks up results and playoff teams from Planitournoi as soon as they're posted.</p>
        <p class="muted small">LERQ schedule copied from Ringuette Québec ${state.lerqUpdatedAt ? `— last changed ${esc(fmtAgo(state.lerqUpdatedAt))}` : '— not available yet'}. Scores appear once they're entered on Ringuette Québec's site.</p>
        ${tournamentSummary()}
      </section>`;

    const search = $('#teamSearch');
    search.addEventListener('input', () => {
      state.teamFilter = search.value;
      const pos = search.selectionStart;
      renderTeams();
      const s = $('#teamSearch'); s.focus(); s.setSelectionRange(pos, pos);
    });
  }

  function updateBadge() {
    const n = state.tracked.size, f = state.favs.size;
    $('#teamCount').textContent = f ? `${f}★ · ${n}` : (n || '');
  }

  function updateFavToggle() {
    const b = $('#favToggle');
    b.hidden = !(state.view === 'upcoming' && state.tracked.size);
    const on = state.upFilter === 'fav';
    b.setAttribute('aria-pressed', String(on));
    b.setAttribute('aria-label', on ? 'Showing favourites only. Tap to show all teams.' : 'Show favourites only');
  }

  function render() {
    document.querySelectorAll('.tabs button').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.view === state.view)));
    updateBadge();
    updateFavToggle();
    if (state.view === 'teams') renderTeams();
    else renderSchedule(state.view);
  }

  // Rink card: the day's games on this pad. In a multi-pad building there's
  // one card per pad that day, side by side: flick sideways (or tap a pad name)
  // to see the others. Games whose pad isn't listed get their own card.
  const rinkView = { panes: [], g: null, idx: 0 };
  const padSort = (a, b) => (a.unknown - b.unknown) || a.label.localeCompare(b.label, 'en', { numeric: true });
  function rinkPanesFor(g) {
    const b = buildingOf(g.arena);
    const day = dayKey(g.start);
    if (!b.key.startsWith('bldg:')) return [{ label: '', title: g.arena, games: iceNeighbours(g).list, rinkId: g.rinkId }];
    const byRink = new Map();
    for (const x of state.byBuilding.get(`${b.key}|${day}`) || [g]) {
      const unknown = padUnknown(x);
      const k = unknown ? 'unknown' : x.rinkId;
      if (!byRink.has(k)) byRink.set(k, { label: unknown ? 'Pad not listed' : (buildingOf(x.arena).pad || x.arena), title: unknown ? b.name : x.arena, unknown: unknown ? 1 : 0, games: [], rinkId: k });
      byRink.get(k).games.push(x);
    }
    return [...byRink.values()].sort(padSort);
  }
  function showRinkPane(i, { scroll = false } = {}) {
    const { panes, g } = rinkView;
    i = Math.max(0, Math.min(panes.length - 1, i));
    rinkView.idx = i;
    const p = panes[i];
    const many = panes.length > 1;
    $('#rinkTitle').textContent = many ? buildingOf(g.arena).name : p.title;
    const nPr = p.games.filter((x) => x.practice).length, nG = p.games.length - nPr;
    $('#rinkSub').textContent = `${many ? `${p.label} · ` : ''}${fmtDay(g.start)} · ${nG} game${nG === 1 ? '' : 's'}${nPr ? ` · ${nPr} practice${nPr === 1 ? '' : 's'}` : ''} listed`;
    document.querySelectorAll('#rinkPads button').forEach((btn, j) => btn.setAttribute('aria-selected', String(j === i)));
    const pill = document.querySelectorAll('#rinkPads button')[i];
    if (pill) pill.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    if (scroll) { const box = $('#rinkPanes'); box.scrollTo({ left: i * box.clientWidth, behavior: 'instant' }); }
  }
  function openRink(gameId) {
    const g = state.games.find((x) => x.key === gameId) || state.practices.find((x) => x.key === gameId);
    if (!g) return;
    const panes = rinkPanesFor(g);
    rinkView.panes = panes; rinkView.g = g;
    const start = Math.max(0, panes.findIndex((p) => p.games.includes(g)));
    const item = (x) => `<li class="${isTracked(x) ? 'tracked' : ''}${x === g ? ' this' : ''}">
      <span class="t">${isFav(x) ? '<span class="fav-star">★</span>' : ''}${fmtRange(x)} <span class="d">${x.practice ? '<span class="chip practice">Practice</span>' : `${esc(x.division)}${x.tournament ? ` · ${esc(x.tournament.short)}` : ''}`}</span></span>
      ${x.practice ? x.teams.map((t) => esc(t.name)).join(' + ') : `${esc(x.away.name)} @ ${esc(x.home.name)}`}</li>`;
    $('#rinkPanes').innerHTML = panes.map((p, i) => `<section class="rink-pane" aria-label="${esc(p.label || p.title)}" data-i="${i}">
      <ol class="rink-list">${p.games.map(item).join('')}</ol></section>`).join('');
    const pads = $('#rinkPads');
    pads.hidden = panes.length < 2;
    pads.innerHTML = panes.length < 2 ? '' : panes.map((p, i) => {
      const mine = p.games.some(isTracked);
      return `<button type="button" role="tab" data-pane="${i}" class="${mine ? 'has-tracked' : ''}">${esc(p.label)}<span class="n" aria-label="${p.games.length} game${p.games.length === 1 ? '' : 's'}">${p.games.length}</span></button>`;
    }).join('') + '<span class="swipe-hint" aria-hidden="true">Swipe ›</span>';
    $('#rinkFoot').textContent = state.showPractices
      ? 'Only league and tournament games, and practices from the clubs listed in Settings, are shown — other groups may also be using this ice.'
      : 'Only NCRRL, GAARA and LERQ league games and Ringette Ontario and Quebec tournament games are listed — other groups may also be using this ice.';
    $('#rinkDialog').showModal();
    showRinkPane(start, { scroll: true });
  }
  $('#rinkPads').addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-pane]');
    if (!btn) return;
    const i = +btn.dataset.pane, box = $('#rinkPanes');
    box.scrollTo({ left: i * box.clientWidth, behavior: 'smooth' });
    showRinkPane(i);
  });
  // Follow the flick: update the title and pad names once the cards settle.
  let paneTimer = null;
  $('#rinkPanes').addEventListener('scroll', () => {
    clearTimeout(paneTimer);
    paneTimer = setTimeout(() => {
      const box = $('#rinkPanes');
      const i = Math.round(box.scrollLeft / Math.max(1, box.clientWidth));
      if (i !== rinkView.idx) showRinkPane(i);
    }, 60);
  }, { passive: true });
  $('#rinkDialog').addEventListener('keydown', (e) => {
    if (rinkView.panes.length < 2 || (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft')) return;
    e.preventDefault();
    const i = rinkView.idx + (e.key === 'ArrowRight' ? 1 : -1), box = $('#rinkPanes');
    box.scrollTo({ left: Math.max(0, Math.min(rinkView.panes.length - 1, i)) * box.clientWidth, behavior: 'smooth' });
    showRinkPane(i);
  });

  // ---------- events ----------
  document.querySelector('.tabs').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-view]');
    if (!b) return;
    state.view = b.dataset.view;
    render();
    window.scrollTo({ top: 0 });
  });

  main.addEventListener('click', async (e) => {
    const goto = e.target.closest('[data-goto]');
    if (goto) { state.view = goto.dataset.goto; render(); return; }
    const arena = e.target.closest('.arena[data-game]');
    if (arena) { openRink(arena.dataset.game); return; }
    if (e.target.id === 'filterMine') { state.teamOnlyMine = !state.teamOnlyMine; renderTeams(); return; }
    const star = e.target.closest('[data-star]');
    if (star) {
      const id = star.dataset.star;
      if (state.favs.has(id)) state.favs.delete(id);
      else { state.favs.add(id); state.tracked.add(id); }
      saveTracked();
      rerenderTeamsKeepingScroll();
      return;
    }
    if (e.target.id === 'shareBtn') {
      const url = shareUrl();
      try {
        if (navigator.share) await navigator.share({ title: 'Ringette Today', text: 'My ringette teams', url });
        else { await navigator.clipboard.writeText(url); setStatus('Link copied.'); }
      } catch {}
    }
  });

  main.addEventListener('change', async (e) => {
    if (e.target.id === 'practiceToggle') {
      state.showPractices = e.target.checked;
      writeJSON(LS.showPractices, state.showPractices);
      if (state.showPractices) await loadPractices(true);
      else { state.practices = []; try { localStorage.removeItem(LS.practices); } catch {} }
      rebuild();
      rerenderTeamsKeepingScroll();
      return;
    }
    const cb = e.target.closest('input[data-team]');
    if (!cb) return;
    const id = cb.dataset.team;
    if (cb.checked) state.tracked.add(id);
    else { state.tracked.delete(id); state.favs.delete(id); } // unfollowing removes the star
    saveTracked();
    rerenderTeamsKeepingScroll();
  });

  function rerenderTeamsKeepingScroll() {
    const y = window.scrollY;
    renderTeams();
    updateBadge();
    window.scrollTo(0, y);
  }

  $('#refreshBtn').addEventListener('click', () => load({ force: true }));
  $('#favToggle').addEventListener('click', () => {
    state.upFilter = state.upFilter === 'fav' ? 'all' : 'fav';
    writeJSON(LS.upFilter, state.upFilter);
    render();
    window.scrollTo({ top: 0 });
  });
  $('#rinkClose').addEventListener('click', () => $('#rinkDialog').close());
  $('#rinkDialog').addEventListener('click', (e) => { if (e.target.id === 'rinkDialog') e.target.close(); });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') load().finally(() => pollLive()); });

  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }

  // ---------- tournament check (for the Thursday scheduled check) ----------
  // Not part of the app's screens: run ringetteTodayCheck() in the browser's
  // console on the live app. It reloads the data, then looks at every
  // tournament in the next `days` days with an Ottawa-area team for the kinds of
  // problems that have bitten before: team names the app can't match, playoff
  // wording it doesn't understand, games the live-score helper can't look up,
  // a missing time zone, data the GitHub jobs haven't refreshed, missing logos.
  // With probe (default), it also asks the helper for one game per tournament.
  // Returns { summary, problems, headsUp, tournaments }. It asks GitHub's public
  // API when each job last ran; nothing about the user is sent anywhere.
  const LOCAL_TEAM = /\b(west ottawa|wora|ottawa|nepean|gloucester|cumberland|gcra|cora|metcalfe|kanata|orl[eé]ans|arnprior|clarence|rockland|kingston|kra|upper ottawa valley|eastern ontario)\b/i;
  const STANDINGS_LABEL = /\b\d+\s*(st|nd|rd|th|er|e|ème)\b|\bplace\b|\bpos\.?\s*\d|\bgroup|\bgroupe|\bpool|\bmeilleure?|\bbest\b|\bpremier|\bdeuxi[eè]me|\bclassement|\bseed/i;
  const PT_REF_LABEL = /\b(winner|loser) of game\s*\w+/i;
  const GITHUB_REPO = 'trevorsimmonds/ringette-today';  // the check asks GitHub when each job last ran
  window.ringetteTodayCheck = async ({ days = 10, probe = true } = {}) => {
    await load({ force: true });
    const nowMs = Date.now(), until = nowMs + days * DAY;
    const problems = [], headsUp = [], tournaments = [];
    const add = (list, tournament, what, detail) => list.push({ tournament, what, detail });
    const hours = (d) => (d ? (nowMs - d.getTime()) / 3600000 : Infinity);
    // Data freshness: when each job last ran successfully, from GitHub's public
    // API (no token; only the check asks, never the app). The data files'
    // updatedAt only moves when the data changes, so a quiet week looked stale.
    // GitHub skips many scheduled runs, so a few hours' gap is only a heads-up.
    // If GitHub can't be reached: the file dates, as a heads-up only.
    const JOBS = [
      { file: 'ramp.yml', name: 'Update RAMP schedules', data: 'ramp.json', at: state.rampUpdatedAt, warn: 3, bad: 12 },
      { file: 'planitournoi.yml', name: 'Update Quebec tournaments', data: 'planitournoi.json', at: state.ptUpdatedAt, warn: 3, bad: 12 },
      { file: 'lerq.yml', name: 'Update LERQ schedule', data: 'quebec.json', at: state.lerqUpdatedAt, warn: 30 },
      { file: 'practices.yml', name: 'Update practices', data: 'practices.json', at: state.practicesUpdatedAt, warn: 6 },
    ];
    await Promise.all(JOBS.map(async (j) => {
      try {
        const r = await fetch(`https://api.github.com/repos/${GITHUB_REPO}/actions/workflows/${j.file}/runs?status=success&per_page=1`, { cache: 'no-store', headers: { Accept: 'application/vnd.github+json' } });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const run = ((await r.json()).workflow_runs || [])[0];
        j.lastRun = run ? new Date(run.updated_at || run.created_at) : null;
      } catch (err) { j.apiError = err.message || String(err); }
    }));
    for (const j of JOBS) {
      if (j.apiError) {
        if (hours(j.at) > j.warn) add(headsUp, null, `Couldn't check the "${j.name}" job`, `GitHub didn't answer (${j.apiError}); ${j.at ? `${j.data} last changed ${fmtAgo(j.at)}, which may just mean nothing changed` : `no date in ${j.data} to go by`}.`);
        continue;
      }
      const h = hours(j.lastRun), when = j.lastRun ? fmtAgo(j.lastRun) : 'never';
      if (j.bad && h > j.bad) add(problems, null, `"${j.name}" job isn't running`, `Last successful run ${when}: check the job's runs on GitHub (failures, or GitHub skipping its schedule).`);
      else if (h > j.warn) add(headsUp, null, `"${j.name}" job ran a while ago`, `Last successful run ${when}. GitHub often skips scheduled runs; worth a look if it keeps growing.`);
    }
    for (const [aid, games] of state.tourGames) {
      const pt = String(aid).startsWith('pt');
      const meta = pt ? state.ptTournaments.find((t) => `pt${t.id}` === String(aid)) : state.tournaments.find((t) => t.aid === aid);
      if (!meta) continue;
      const start = parseLocal(meta.start), end = parseLocal(meta.end);
      if (!start || !end || end.getTime() + DAY < nowMs || start.getTime() > until) continue;
      const name = meta.name;
      const real = (t) => (pt ? !!t.ptId : !isSlotName(t.name));
      const localTeams = new Map();
      for (const g of games) for (const t of [g.home, g.away]) if (real(t) && LOCAL_TEAM.test(t.ptName || t.name)) localTeams.set(t.ptName || t.name, { t, g });
      if (!localTeams.size) continue;
      // 1. Ottawa-area teams the app can't connect to a league team (so nobody following them sees these games).
      const unmatched = [...localTeams.values()].filter(({ t }) => (pt ? String(t.id).startsWith('pt:') : String(t.id).startsWith('ramp:') || (t.rampId && !state.teams.has(t.id))));
      const matched = [...localTeams.values()].filter((x) => !unmatched.includes(x));
      for (const { t, g } of unmatched) {
        // A problem when the league has a team of that club and age the app
        // should have matched; otherwise the team just isn't in a league the app follows.
        const tn = t.ptName || t.name, al = ageLevel(g.ptDivision || g.division) || ageLevel(tn);
        const keys = new Set(clubGuesses(tn).map((c) => c.key));
        const likely = al ? [...state.teams.values()].filter((lt) => {
          const tl = ageLevel(lt.baseDivision || lt.division) || ageLevel(lt.name);
          return tl && tl.age === al.age && keys.has(clubOf(lt.name).key);
        }) : [];
        if (likely.length) add(problems, name, 'Ottawa-area team not matched', `"${tn}" (${g.ptDivision || g.division}) isn't linked to ${likely.slice(0, 3).map((x) => `"${x.name}"`).join(' or ')}, so people following that team won't see these games.`);
        else add(headsUp, name, 'Team not in a followed league', `"${tn}" (${g.ptDivision || g.division}): no league team of that club and age to link it to.`);
      }
      const localDivs = new Set([...localTeams.values()].map(({ g }) => (pt ? g.ptDivision : g.baseDivision)));
      // 2. Playoff wording the app doesn't understand.
      const labels = new Set();
      for (const g of games) {
        if (!localDivs.has(pt ? g.ptDivision : g.baseDivision)) continue;  // only divisions with Ottawa-area teams
        const ls = pt ? [g.home, g.away].filter((t) => !t.ptId).map((t) => t.ptName)
          : [g.homeSlot, g.awaySlot, ...[g.home, g.away].filter((t) => isSlotName(t.name)).map((t) => t.name)].filter(Boolean);
        for (const l of ls) if (l && !/^(home|away|tbd|tba)$/i.test(l.trim())) labels.add(l.trim());
      }
      // Labels that name the games feeding them ("w 212", "Winner Semi 1") must be
      // ones the app can read; labels that don't ("U14B Final") get their teams
      // from the standings, which the app shows once the tournament posts them.
      const REFS = /\b(winner|loser|gagnant|perdant|vainqueur)\b|\b[wl]\s*#?\d+\b|\bgame\s*#?\s*\d|\bmatch\s*#?\s*\w*\d/i;
      const understood = (l) => STANDINGS_LABEL.test(l) && !REFS.test(l) || !!semiKind(l) || PT_REF_LABEL.test(pt ? ptPlaceholder(l) : l);
      const unread = [...labels].filter((l) => REFS.test(l) && !understood(l));
      const plainLabels = [...labels].filter((l) => !REFS.test(l) && !understood(l) && !(PLAIN_FINAL.test(l) && !NOT_FINAL.test(l)));
      for (const l of unread.slice(0, 4)) add(problems, name, 'Playoff wording not understood', `"${l}": the app can't tell which games feed this one, so it can't show possible semis or finals.`);
      if (unread.length > 4) add(problems, name, 'Playoff wording not understood', `…and ${unread.length - 4} more labels like these.`);
      if (plainLabels.length) add(headsUp, name, 'Playoff teams set by the tournament', `${plainLabels.slice(0, 4).map((l) => `"${l}"`).join(', ')}${plainLabels.length > 4 ? '…' : ''}: no games named, so these show once the tournament posts the teams.`);
      // What the app will make of each playoff division: is there a final (for
      // the Champions/Finalists banners), and do a final's semi-final links add
      // up (for possible finals)? Arnprior 2026 had finals labelled just "Final".
      for (const div of localDivs) {
        const inDiv = games.filter((g) => (pt ? g.ptDivision : g.baseDivision) === div && !g.cancelled);
        const playoff = pt ? inDiv.filter((g) => g.ptRound) : inDiv.filter((g) => g.homeSlot || g.awaySlot);
        if (!playoff.length || /\bfun\s*\d|\bu[79]\b|novice c/i.test(div)) continue;  // FUN: no standings or finals
        if (!playoff.some((g) => g.round === 'Final')) add(problems, name, 'Final not recognized', `${div}: ${playoff.length} playoff game(s) but none the app sees as the final (labels like ${[...new Set(playoff.flatMap((g) => (pt ? [g.home.ptName, g.away.ptName] : [g.homeSlot, g.awaySlot])).filter(Boolean))].slice(0, 3).map((l) => `"${l}"`).join(', ')}), so no Champions or Finalists banner. The final may not be on the schedule yet, or its wording may be new.`);
        if (pt) continue;
        for (const pool of new Set(playoff.map(poolOf))) {
          const inPool = playoff.filter((g) => poolOf(g) === pool);
          const fed = inPool.filter((g) => semiKind(g.homeSlot) || semiKind(g.awaySlot));
          if (!fed.length) continue;
          const firstFed = Math.min(...fed.map((g) => g.start.getTime()));
          const before = inPool.filter((g) => !semiKind(g.homeSlot) && !semiKind(g.awaySlot) && g.start.getTime() < firstFed);
          const expected = semisNamed(fed);
          if (expected !== before.length) add(problems, name, 'Semi-finals don\'t line up', `${div}${pool ? ` (${pool})` : ''}: the final names ${expected < 1 ? 'its semis in mixed wording' : `${expected} semi-final(s)`} but the app finds ${before.length} playoff game(s) before it, so it can't show possible finals.`);
        }
      }
      // 3. Games the live-score helper can't look up.
      const noKey = games.filter((g) => !liveKey(g));
      if (noKey.length) add(problems, name, 'Live results not possible', `${noKey.length} of ${games.length} games have no game number or ID the helper can use.`);
      // End times that run into the next game on the same ice (Ajax 2026: two hours, a game every hour).
      const overlaps = (state.overlapEnds && state.overlapEnds.get(aid)) || 0;
      if (overlaps >= 5) add(headsUp, name, 'End times run into the next game', `${overlaps} games are listed as ending after the next game on the same ice starts (the app shows them as listed, so before/after says "overlaps"). Worth telling the organizer.`);
      // Pads of one building the app doesn't group (Ajax 2026: "Ajax Community
      // Arena 1"–"4" had no dash, so the rink popup showed each pad alone).
      const stems = new Map();
      for (const g of games) {
        if (g.cancelled || !g.arena || buildingOf(g.arena).key.startsWith('bldg:')) continue;
        const m = /^(.+?)\s*(?:[-–,]\s*)?(?:pad|arena|rink|ice|glace|sheet|surface|patinoire)?\s*#?\s*(?:[a-z]|\d{1,2})$/i.exec(g.arena.trim());
        if (!m || m[1].trim().length < 4) continue;
        const k = plain(m[1]).replace(/[^a-z0-9]+/g, ' ').trim();
        if (!stems.has(k)) stems.set(k, new Set());
        stems.get(k).add(g.arena.trim());
      }
      for (const set of stems.values()) {
        if (set.size < 2) continue;
        const list = [...set].sort();
        add(problems, name, 'Pads not grouped', `${list.map((x) => `"${x}"`).join(', ')} look like pads of one building, but the app treats each as its own rink, so the rink popup and "also here" don't show the other pads. Teach buildingOf this naming.`);
      }
      // 4. Time zone: RAMP tournaments outside Ontario/Quebec need tz in tournaments.json.
      const prov = /,\s*([A-Z]{2})\s*$/.exec(meta.city || '')?.[1];
      if (!pt && prov && !['ON', 'QC'].includes(prov) && !meta.tz) add(problems, name, 'Time zone missing', `${meta.city} may not be on Ottawa time: add "tz" to tournaments.json.`);
      // 5. Logos (cosmetic).
      const divs = new Set(matched.concat(unmatched).map(({ g }) => g.baseDivision));
      const noLogo = new Set();
      for (const g of games) if (divs.has(g.baseDivision)) for (const t of [g.home, g.away]) if (real(t) && !logoFor(t.logoName || t.name, t.logoLeague || g.league)) noLogo.add(t.ptName || t.name);
      if (noLogo.size) add(headsUp, name, 'No logo', [...noLogo].slice(0, 8).join(', ') + (noLogo.size > 8 ? `, and ${noLogo.size - 8} more` : ''));
      // 6. Can the helper read this tournament's games? One game, a played one if any.
      let helper = null;
      if (probe) {
        const sample = games.find((g) => g.completed && liveKey(g)) || games.find((g) => liveKey(g));
        const k = sample && liveKey(sample);
        if (k) {
          try {
            const [, tid, num] = k.split(':');
            const url = k.startsWith('pt:') ? `${LIVE_URL}/pt/${tid}?g=${num}` : `${LIVE_URL}/games?g=${k}`;
            const res = await fetch(url, { signal: AbortSignal.timeout(12000) });
            const j = await res.json();
            const v = j.games && Object.values(j.games)[0];
            const ok = res.ok && v && !v.error && (k.startsWith('pt:') ? v.home && v.away : v.teams);
            helper = ok ? 'reads games' : `couldn't read game ${k} (${(v && v.error) || j.error || `HTTP ${res.status}`})`;
            if (!ok) add(problems, name, 'Live-score helper can\'t read games', helper);
          } catch (err) { helper = `no answer (${err.message})`; add(problems, name, 'Live-score helper didn\'t answer', helper); }
        }
      }
      tournaments.push({ name, start: meta.start, end: meta.end, source: pt ? 'Planitournoi' : 'RAMP', teams: matched.map(({ t }) => t.ptName || t.name), unmatched: unmatched.map(({ t }) => t.ptName || t.name), games: games.length, playoffLabels: [...labels].slice(0, 12), helper });
    }
    // Practices (practices.json), checked whatever the setting says.
    let practices = null;
    try {
      const pr = await getJSON(FIXTURE ? 'fixture-practices.json' : 'practices.json');
      const upd = pr.updatedAt ? new Date(pr.updatedAt) : null;
      if (hours(upd) > 72) add(headsUp, null, 'Practice data is old', `practices.json last changed ${upd ? fmtAgo(upd) : 'never'}: is the "Update practices" job running?`);
      for (const c of pr.clubs || []) {
        const club = `Practices · ${c.name}`;
        if (!c.ok) add(problems, club, 'Practice calendar not read', `${c.name}: ${c.error || 'no answer'}${c.practices ? ` (the app keeps showing the ${c.practices} practices it had)` : ''}.`);
        else if (!c.practices) add(headsUp, club, 'No practices posted', `${c.name}: its calendar has no practices in the next six weeks.`);
        else if ((c.teamsWithout || []).length) {
          const t = c.teamsWithout;
          add(headsUp, club, 'Teams with no practices in the next 2 weeks', `${c.name}: ${t.slice(0, 6).join(', ')}${t.length > 6 ? ` and ${t.length - 6} more` : ''} (the team doesn't post them, or its name didn't match).`);
        }
      }
      practices = { updatedAt: pr.updatedAt || null, clubs: (pr.clubs || []).map((c) => `${c.name}: ${c.ok ? `${c.practices} practices` : 'not read'}`) };
    } catch (err) { add(headsUp, null, 'Practices not available', `practices.json couldn't be read (${err.message}).`); }

    // One line per tournament and kind of finding: "U14A: …" ×5 becomes one line naming the divisions.
    const merge = (list) => {
      const out = [], by = new Map();
      for (const x of list) {
        const k = `${x.tournament}|${x.what}`;
        if (!by.has(k)) { by.set(k, { ...x, more: [] }); out.push(by.get(k)); } else by.get(k).more.push(x.detail);
      }
      return out.map(({ more, ...x }) => {
        if (!more.length) return x;
        const divs = more.map((d) => /^([^:"]{1,24}):/.exec(d)?.[1]).filter(Boolean);
        return { ...x, detail: `${x.detail} Same in ${divs.length === more.length ? divs.join(', ') : `${more.length} more`}.` };
      });
    };
    const P = merge(problems), H = merge(headsUp);
    const summary = `${tournaments.length} tournament(s) with Ottawa-area teams in the next ${days} days: ${P.length} problem(s), ${H.length} heads-up.`;
    return { summary, checkedAt: new Date().toISOString(), problems: P, headsUp: H, tournaments, practices };
  };

  render();
  load().finally(() => pollLive());
  setInterval(() => setStatus(), 60000);
  setInterval(() => pollLive(), LIVE_EVERY_MS);
})();
