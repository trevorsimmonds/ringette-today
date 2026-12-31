# "WSF vs WSF" finals (Whitby 3190, Cambridge 3102, Jan 2027): the final is fed by
# the division's two semis (1st vs 4th, 2nd vs 3rd), so the possible finalists show
# and the Thursday check no longer flags them. Uses test/whitby-cambridge-2027.json
# (raw "WSF", as RAMP has it) turned into what the job now writes ("Winner Semi-Final"
# + homeSlot/awaySlot). Run with the app served on port 8765.
# Also: "Iroquois Park Sports Centre 1"–"6" are pads of one building.
import asyncio, json, re
from playwright.async_api import async_playwright
bad = 0
def check(ok, what):
    global bad
    print(('ok   ' if ok else 'FAIL ') + what); bad += not ok
def label(n):
    m = re.match(r'^([WL])\.?\s*([SQ])\.?\s*F\.?\s*(\d*)$', (n or '').strip(), re.I)
    if not m: return n
    return f"{'Winner' if m[1].upper() == 'W' else 'Loser'} {'Semi-Final' if m[2].upper() == 'S' else 'Quarter-Final'}{' ' + m[3] if m[3] else ''}"
base = json.load(open('ramp.json')); fx = json.load(open('test/whitby-cambridge-2027.json'))
for aid, t in fx['tournaments'].items():
    for g in t['games']:
        for side, slot in (('HomeTeamName', 'homeSlot'), ('AwayTeamName', 'awaySlot')):
            if label(g[side]) != g[side]: g[side] = label(g[side]); g[slot] = g[side]
    base['tournaments'][aid] = t
# Sunday morning: RAMP has put the round-robin finishers into the U19B semis.
SEMI_TEAMS = {2167169: ((409213, 'West Ottawa Wild U19B - Gill'), (410657, 'Oshawa Storm U19B')),
              2167171: ((398770, 'Ajax Pickering Power U19B'), (403083, 'London Lynx U19B'))}
for g in fx['tournaments']['3190']['games']:
    if g['GID'] in SEMI_TEAMS:
        (g['homeTID'], g['HomeTeamName']), (g['awayTID'], g['AwayTeamName']) = SEMI_TEAMS[g['GID']]
BODY = json.dumps(base)
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch()
        ctx = await b.new_context(viewport={'width': 390, 'height': 900}, timezone_id='America/Toronto')
        await ctx.route(lambda u: not u.startswith('http://localhost'), lambda r: r.abort())
        await ctx.route('**/ramp.json*', lambda r: r.fulfill(status=200, content_type='application/json', body=BODY))
        pg = await ctx.new_page(); errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
        await pg.clock.install(time='2027-01-10T07:30:00-05:00')
        await pg.goto('http://localhost:8765/#teams=409213'); await pg.wait_for_timeout(2000)
        await pg.goto('http://localhost:8765/#teams=409213'); await pg.wait_for_timeout(1500)
        cards = await pg.evaluate("() => [...document.querySelectorAll('main .card')].map(c => (c.classList.contains('possible') ? '[POSSIBLE] ' : '') + c.innerText.replace(/\\s+/g, ' '))")
        cards = [c for c in cards if 'Iroquois' in c]
        for c in cards: print('   ', c[:260])
        fin = [c for c in cards if '1:30 PM' in c]
        check(len(fin) == 1 and '[POSSIBLE]' in fin[0] and 'FINAL' in fin[0].upper(), 'U19B Gill follower sees the 1:30 PM final as a possible game')
        check(fin and all(t in fin[0] for t in ('Oshawa', 'Ajax', 'London')), 'possible final lists the other semi-finalists')
        card = pg.locator('main .card', has_text='Iroquois Park Sports Centre 5').first
        await card.locator('.arena').first.click(); await pg.wait_for_timeout(400)
        pop = await pg.evaluate("() => (document.querySelector('#rinkPanes')?.closest('dialog,[role=dialog],.sheet,.panel') || document.body).innerText")
        print('    popup:', ' | '.join(pop.split('\n')[:10]))
        check(all(f'Pad {n}' in pop for n in (1, 2, 3, 4, 6)), 'Iroquois Pad 5 popup lists the other pads (1, 2, 3, 4, 6)')
        await pg.click('#rinkClose'); await pg.wait_for_timeout(200)
        res = await pg.evaluate("() => ringetteTodayCheck({ days: 14 })")
        txt = json.dumps(res)
        hits = [x for x in (res.get('problems', []) + res.get('headsUp', []) if isinstance(res, dict) else []) if re.search('Whitby|Cambridge', json.dumps(x))]
        for h in hits: print('   still:', json.dumps(h)[:300])
        check(not re.search(r'Final not recognized[^"]*(Whitby|Cambridge)|(Whitby|Cambridge)[^"]*Final not recognized', txt), 'check: no "Final not recognized" for Whitby/Cambridge')
        check(not re.search(r"Semi-finals don.t line up[^\"]*(Whitby|Cambridge)|(Whitby|Cambridge)[^\"]*Semi-finals don.t line up", txt), 'check: no "Semi-finals don\'t line up" for Whitby/Cambridge')
        check(not [x for x in res['problems'] if x['what'] == 'Pads not grouped'], 'check: no "Pads not grouped" (Iroquois, Gilles-Chabot)')
        check(not errs, f'no page errors {errs}')
        await ctx.close()
asyncio.run(main()); print('\n' + (f'{bad} failed' if bad else 'All checks passed'))
