# Ajax-style finals too ("U14AA Winner 4th vs 1st", 2026-12-06), see ajax() below.
# Fredericton-style playoffs (2026-11-29): semis seeded from the standings
# ("U14 Tier 1 - 1st Place") and a final named by game number ("Winner of Game
# 207"). Uses the real ramp.json from before the weekend (Fri morning) and fills
# in what happened on Sunday. Run from the project folder with the app on a port
# (default 8796); needs ramp.json from 2026-11-27 (tournament 1941).
import asyncio, json, sys
from playwright.async_api import async_playwright
PORT = sys.argv[1] if len(sys.argv) > 1 else '8796'
BASE = json.load(open('ramp.json'))
WO, FYRA, SHED, NC = ('West Ottawa U14AA', 411786), ('FYRA U14 Tier 1 Stars', 418685), ('Shediac/Cap Pele U14 Tier 1 Xplosion', 411785), ('Nova Central U14 Tier 1 (Halfyard)', 411783)
SEMI1, SEMI2, FINAL = 2129264, 2129269, 2129283
KEITH, MOORE = 409192, 409185
def data(semis_teams=False, semis_scores=False):
    d = json.loads(json.dumps(BASE))
    for g in d['tournaments']['1941']['games']:
        if semis_teams and g['GID'] in (SEMI1, SEMI2):
            (h, a) = (SHED, NC) if g['GID'] == SEMI1 else (WO, FYRA)
            g['HomeTeamName'], g['homeTID'], g['AwayTeamName'], g['awayTID'] = h[0], h[1], a[0], a[1]
            if semis_scores:
                g['homeScore'], g['awayScore'], g['completed'] = (4, 1, True) if g['GID'] == SEMI1 else (6, 1, True)
    return json.dumps(d)
AJAX_SEMI14, AJAX_SEMI23, AJAX_FINAL = 2137634, 2137635, 2137636
def ajax(played=False):
    # The final as the fixed job reads it: "U14AA Winner 4th vs 1st" vs "U14AA Winner 3rd vs 2nd".
    d = json.loads(json.dumps(BASE))
    for g in d['tournaments']['3044']['games']:
        if g['GID'] == AJAX_FINAL:
            g['HomeTeamName'] = g['homeSlot'] = 'U14AA Winner 4th vs 1st'
            g['AwayTeamName'] = g['awaySlot'] = 'U14AA Winner 3rd vs 2nd'
        if g['GID'] == AJAX_SEMI14:
            g['HomeTeamName'], g['homeTID'], g['AwayTeamName'], g['awayTID'] = 'West Ottawa Wild U14AA - Gorham', 401648, 'Oshawa U14AA', 401130
            if played: g['homeScore'], g['awayScore'], g['completed'] = 3, 2, True
        if g['GID'] == AJAX_SEMI23:
            g['HomeTeamName'], g['homeTID'], g['AwayTeamName'], g['awayTID'] = 'Guelph U14AA', 401129, 'Nepean Ravens U14AA - Price', 398266
            if played: g['homeScore'], g['awayScore'], g['completed'] = 1, 4, True
    return json.dumps(d)
MACKEY, FOREST, LUGG, DOHERTY, WATERLOO = 409133, 399349, 409131, 409132, 398670
def ajax_u12(played=False):
    # Ajax U12A: two pools (PURPLE, YELLOW), each with "2nd vs 3rd" then "1st vs Winner 3rd vs 2nd".
    d = json.loads(json.dumps(BASE))
    for g in d['tournaments']['3044']['games']:
        if g['GID'] == 2137551:  # PURPLE semi
            g['HomeTeamName'], g['homeTID'], g['AwayTeamName'], g['awayTID'] = 'Ottawa Ice U12A - Doherty', DOHERTY, 'Waterloo Wildfire U12A', WATERLOO
        if g['GID'] == 2137552:  # YELLOW semi
            g['HomeTeamName'], g['homeTID'], g['AwayTeamName'], g['awayTID'] = 'West Ottawa Wild U12A - Mackey', MACKEY, 'Forest Xtreme U12A', FOREST
            if played: g['homeScore'], g['awayScore'], g['completed'] = 3, 1, True
        if g['GID'] == 2137554:  # YELLOW final: 1st place known
            g['HomeTeamName'], g['homeTID'] = 'Nepean Ravens U12A - Lugg', LUGG
    return json.dumps(d)
def arnprior():
    # Arnprior 2026: the U16 B final is just "U16 B Final" vs "U16 B Final" (top two from the standings).
    d = json.loads(json.dumps(BASE))
    for g in d['tournaments']['3023']['games']:
        if g['GID'] == 2141647:
            g['HomeTeamName'], g['homeTID'], g['homeScore'] = 'West Ottawa Wild U16B - Keith', KEITH, 7
            g['AwayTeamName'], g['awayTID'], g['awayScore'] = 'Gloucester Cumberland Devils U16B - Moore', MOORE, 4
            g['completed'] = True
    return json.dumps(d)
async def run(b, title, at, body, teams='401648', helper=None, tab='upcoming', tz='America/Moncton', day='2026-11-29', offset='-04:00'):
    ctx = await b.new_context(viewport={'width': 390, 'height': 900}, timezone_id=tz)
    asked = []
    async def route(r):
        u = r.request.url
        if u.startswith('http://localhost'):
            if u.split('?')[0].endswith('/ramp.json'): return await r.fulfill(status=200, content_type='application/json', body=body)
            return await r.continue_()
        if u.startswith('https://ringette-live.ringettetoday.workers.dev/'):
            ks = u.split('?g=')[-1].split(',')
            asked.extend(ks)
            games = {k: (helper or {}).get(k, {'error': 'not in this test'}) for k in ks}
            return await r.fulfill(status=200, content_type='application/json', headers={'Access-Control-Allow-Origin': '*'}, body=json.dumps({'asOf': '2026-11-29T12:00:00Z', 'games': games}))
        return await r.abort()
    await ctx.route('**/*', route)
    pg = await ctx.new_page(); errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
    await pg.clock.install(time=f'{day}T{at}:00{offset}')
    await pg.goto(f'http://localhost:{PORT}/#teams={teams}'); await pg.wait_for_timeout(2500)
    if tab == 'results': await pg.click('[data-view=results]'); await pg.wait_for_timeout(300)
    cards = await pg.evaluate("""() => [...document.querySelectorAll('main .card, main .champ-banner')].filter(c => c.classList.contains('champ-banner') || /U14 Tier 1|U14AA|U16B|U12A/.test(c.innerText) && /Lady Beaverbrook|Willie|Ajax|Pickering|Don Beer|Chestnut|Nick Smith|Community Arena/i.test(c.innerText)).map(c => c.innerText.replace(/\\s+/g, ' ').replace(/ — (standings|tournament website)[^)]*\\)?/g, '').slice(0, 260))""")
    print(f'== {title} ({at}) helper asked: {sorted(set(asked)) or "never"}')
    for c in cards: print('   ', c)
    if errs: print('   ERRORS', errs)
    await ctx.close()
    return sorted(set(asked)), cards, errs
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(); bad = 0
        def check(ok, what):
            nonlocal bad
            print(('ok   ' if ok else 'FAIL ') + what); bad += 0 if ok else 1
        fin = lambda cs: [c for c in cs if 'Willie' in c]
        # 1. Semis decided, final still "Winner of Game 207 vs Winner of Game 202"
        a, c, e = await run(b, 'semis decided, final not filled in', '10:30', data(True, True))
        f = fin(c)
        check(len(f) == 1 and 'West Ottawa' in f[0] and 'Shediac' in f[0], 'final shows West Ottawa vs Shediac from the semi results')
        check(not e, 'no page errors')
        # 2. Semis seeded, not played yet
        a, c, e = await run(b, 'semis seeded, not played', '08:30', data(True, False))
        f = fin(c)
        check(len(f) == 1 and 'POSSIBLE GAME' in f[0] and 'If West Ottawa U14AA wins the 9:00 semi' in f[0], 'possible final: "if West Ottawa wins the 9:00 semi"')
        check(sum('Lady Beaverbrook' in x for x in c) == 1, 'semi with West Ottawa shows; the other semi does not')
        # 3. Before the tournament has put teams in the semis: the app asks the helper about them
        semi_pages = {f'fredericton:{SEMI2}': {'asOf': '2026-11-29T11:00:00Z', 'teams': {'home': WO[0], 'away': FYRA[0]}, 'score': None, 'final': False},
                      f'fredericton:{SEMI1}': {'asOf': '2026-11-29T11:00:00Z', 'teams': {'home': SHED[0], 'away': NC[0]}, 'score': None, 'final': False}}
        a, c, e = await run(b, 'semis not seeded in the data; helper has them', '07:30', data(False), helper=semi_pages)
        check({f'fredericton:{SEMI1}', f'fredericton:{SEMI2}', f'fredericton:{FINAL}'} <= set(a), 'asks the helper about the undecided semis and the final')
        check(any('Lady Beaverbrook' in x and 'West Ottawa' in x and 'FYRA' in x for x in c), 'semi with West Ottawa shows once the helper has the teams')
        # 4. Final filled in on the game page, not yet in the data
        fin_page = {f'fredericton:{FINAL}': {'asOf': '2026-11-29T15:30:00Z', 'teams': {'home': WO[0], 'away': SHED[0]}, 'score': None, 'final': False}}
        a, c, e = await run(b, 'final teams on the game page only', '11:30', data(True, True), helper=fin_page)
        f = fin(c)
        check(len(f) == 1 and 'West Ottawa' in f[0] and 'Shediac' in f[0], 'final shows with its teams')
        # 5. Someone not following anyone in this division
        a, c, e = await run(b, 'not following anyone there', '10:30', data(True, True), teams='409206')
        check(not [x for x in a if x.startswith('fredericton:')], 'no helper requests for Fredericton')
        # 6. Ajax: semis seeded, final named "Winner 4th vs 1st" / "Winner 3rd vs 2nd"
        aj = dict(tz='America/Toronto', day='2026-12-06', offset='-05:00')
        a, c, e = await run(b, 'Ajax: semis seeded, not played', '08:00', ajax(), **aj)
        f = [x for x in c if '2:00 PM –' in x]
        check(len(f) == 1 and 'POSSIBLE GAME' in f[0] and 'If Gorham wins the 8:15 semi' in f[0], 'Ajax: possible final "if Gorham wins the 8:15 semi"')
        a, c, e = await run(b, 'Ajax: semis played', '11:00', ajax(True), **aj)
        f = [x for x in c if '2:00 PM –' in x]
        check(len(f) == 1 and 'Gorham' in f[0] and 'Nepean' in f[0] and 'FROM BRACKET' in f[0].upper(), 'Ajax: final shows Gorham vs Nepean from the semi results')
        check(not e, 'Ajax: no page errors')
        # 8. Ajax U12A: two pools in one division, each with its own final
        aj = dict(tz='America/Toronto', day='2026-12-06', offset='-05:00')
        a, c, e = await run(b, 'Ajax U12A pools: semis seeded', '08:30', ajax_u12(), teams=str(MACKEY), **aj)
        f2, f1 = [x for x in c if '2:00 PM –' in x and 'U12A' in x], [x for x in c if '1:00 PM –' in x and 'U12A' in x]
        check(len(f2) == 1 and 'If Mackey wins the 9:00 semi' in f2[0] and 'Nepean' in f2[0], 'Ajax U12A: Yellow possible final "if Mackey wins the 9:00 semi" vs Nepean')
        check(not f1, 'Ajax U12A: the Purple final is not on Mackey\'s list')
        a, c, e = await run(b, 'Ajax U12A pools: Mackey won the semi', '11:00', ajax_u12(True), teams=str(MACKEY), **aj)
        f2 = [x for x in c if '2:00 PM –' in x and 'U12A' in x]
        check(len(f2) == 1 and 'Mackey' in f2[0] and 'Nepean' in f2[0] and 'FROM BRACKET' in f2[0].upper(), 'Ajax U12A: Yellow final Mackey vs Nepean from the semi result')
        a, c, e = await run(b, 'Ajax U12A pools: following Ottawa Ice (Purple)', '08:30', ajax_u12(), teams=str(DOHERTY), **aj)
        f1, f2 = [x for x in c if '1:00 PM –' in x and 'U12A' in x], [x for x in c if '2:00 PM –' in x and 'U12A' in x]
        check(len(f1) == 1 and 'If Doherty wins the 8:00 semi' in f1[0] and not f2, 'Ajax U12A: Purple possible final for Ottawa Ice, no Yellow final')
        check(not e, 'Ajax U12A: no page errors')
        # 7. Arnprior: a final named only "U16 B Final" still gets its banners
        ar = dict(tz='America/Toronto', day='2026-11-29', offset='-05:00', tab='results')
        a, c, e = await run(b, 'Arnprior final, following the winner', '14:00', arnprior(), teams=str(KEITH), **ar)
        check(any('CHAMPIONS' in x.upper() and 'Keith' in x and '7–4' in x for x in c), 'Arnprior: Champions banner for Keith')
        a, c, e = await run(b, 'Arnprior final, following the loser', '14:00', arnprior(), teams=str(MOORE), **ar)
        check(any('FINALISTS' in x.upper() and 'Moore' in x for x in c), 'Arnprior: Finalists banner for Moore')
        print('All checks passed' if not bad else f'{bad} check(s) failed')
        await b.close(); sys.exit(1 if bad else 0)
asyncio.run(main())
