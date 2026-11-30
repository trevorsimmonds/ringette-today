# The Thursday tournament check (ringetteTodayCheck() in app.js), run against
# the real data files with the clock set to Thursday 2026-11-26, the helper
# faked: Pointe-Claire's helper answer fails, the others work.
# Run with the app served on a port (default 8796); needs this weekend's data
# (ramp.json 2026-11-27, planitournoi.json 2026-11-27).
import asyncio, json, sys
from playwright.async_api import async_playwright
PORT = sys.argv[1] if len(sys.argv) > 1 else '8796'
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(); ctx = await b.new_context(timezone_id='America/Toronto')
        asked = []
        async def route(r):
            u = r.request.url
            if u.startswith('http://localhost'): return await r.continue_()
            if u.startswith('https://ringette-live.ringettetoday.workers.dev/'):
                asked.append(u.split('workers.dev')[1])
                if '/pt/23669' in u: return await r.fulfill(status=502, content_type='application/json', headers={'Access-Control-Allow-Origin': '*'}, body='{"error":"no answer from Planitournoi in 8s"}')
                k = u.split('?g=')[1]
                v = {'num': 1, 'home': {'name': 'A'}, 'away': {'name': 'B'}, 'score': None} if '/pt/' in u else {'teams': {'home': 'A', 'away': 'B'}, 'score': None, 'asOf': 'x'}
                return await r.fulfill(status=200, content_type='application/json', headers={'Access-Control-Allow-Origin': '*'}, body=json.dumps({'asOf': 'x', 'games': {k: v}}))
            return await r.abort()
        await ctx.route('**/*', route)
        pg = await ctx.new_page(); errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
        await pg.clock.install(time='2026-11-26T09:00:00-05:00')
        await pg.goto(f'http://localhost:{PORT}/'); await pg.wait_for_timeout(1500)
        r = await pg.evaluate('ringetteTodayCheck()')
        print(r['summary'])
        for k in ('problems', 'headsUp'):
            for x in r[k]: print(f"  {k[:4]} | {x['tournament']} | {x['what']} | {x['detail'][:120]}")
        bad = 0
        def check(ok, what):
            nonlocal bad
            print(('ok   ' if ok else 'FAIL ') + what); bad += 0 if ok else 1
        by = lambda what, t=None: [x for x in r['problems'] if x['what'] == what and (t is None or t in (x['tournament'] or ''))]
        check(len(r['tournaments']) >= 5 and any('Fredericton' in t['name'] for t in r['tournaments']), "finds this weekend's tournaments with Ottawa-area teams")
        check(by("Live-score helper can't read games", 'Pointe-Claire'), 'flags the helper failing for Pointe-Claire')
        check(not by("Live-score helper can't read games", 'Fredericton') and any(t['helper'] == 'reads games' for t in r['tournaments'] if 'Fredericton' in t['name']), 'helper fine for Fredericton')
        check(len(asked) == len(r['tournaments']), 'one helper request per tournament')
        check(by('Playoff wording not understood', 'Ajax'), "flags Ajax's split final labels (until the job re-reads them)")
        check(not by('Ottawa-area team not matched'), 'no unmatched Ottawa-area teams (WORA, Metcalfe now match)')
        check(not by('Time zone missing'), 'Fredericton has its time zone')
        check(by('Final not recognized', 'Kingston'), "Kingston: no final on the schedule yet (step-ladder playoffs)")
        check(not by('Final not recognized', 'Arnprior'), 'Arnprior: "U16 B Final" is seen as the final; FUN divisions skipped')
        check(len([x for x in r['problems'] if x['what'] == 'Final not recognized' and 'Kingston' in x['tournament']]) == 1, 'Kingston: the three divisions merged into one line')
        check(not errs, 'no page errors')
        print('All checks passed' if not bad else f'{bad} check(s) failed')
        await b.close(); sys.exit(1 if bad else 0)
asyncio.run(main())
