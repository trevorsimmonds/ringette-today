# Rinks named without a dash ("Ajax Community Arena 3", "Don Beer Arena 1")
# group with the building's other pads: the rink popup lists every pad, and
# cards show what's on the other pads ("Also here"). Uses the real ramp.json
# from 2026-11-27 with the app on a port (default 8796). Also: the Thursday
# check flags pads the app doesn't group.
import asyncio, sys
from playwright.async_api import async_playwright
PORT = sys.argv[1] if len(sys.argv) > 1 else '8796'
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(); bad = 0
        def check(ok, what):
            nonlocal bad
            print(('ok   ' if ok else 'FAIL ') + what); bad += 0 if ok else 1
        ctx = await b.new_context(viewport={'width': 390, 'height': 900}, timezone_id='America/Toronto')
        await ctx.route('**/*', lambda r: r.continue_() if r.request.url.startswith('http://localhost') else r.abort())
        pg = await ctx.new_page(); errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
        await pg.clock.install(time='2026-12-03T12:00:00-05:00')
        await pg.goto(f'http://localhost:{PORT}/#teams=401648'); await pg.wait_for_timeout(2500)
        for rink, others in [('Ajax Community Arena 3', ['Pad', 'Arena 1', 'Arena 2', 'Arena 4']), ('Don Beer Arena 1', ['Arena 2', 'Arena 3'])]:
            card = pg.locator('main .card', has_text=rink).first
            await card.locator('.arena').first.click(); await pg.wait_for_timeout(400)
            tabs = await pg.evaluate("() => (document.querySelector('#rinkPanes')?.closest('dialog,[role=dialog],.sheet,.panel') || document.body).innerText")
            print('   ', rink, '→', ' | '.join(tabs.split('\n')[:8]))
            check(all(o in tabs for o in others[1:]), f'{rink}: popup lists the other pads ({", ".join(others[1:])})')
            await pg.click('#rinkClose'); await pg.wait_for_timeout(200)
        r = await pg.evaluate("ringetteTodayCheck({ probe: false })")
        flagged = [x for x in r['problems'] if x['what'] == 'Pads not grouped']
        check(not flagged, f'Thursday check: no ungrouped pads with the real data {[x["detail"][:80] for x in flagged]}')
        # A naming the app doesn't know ("Don Beer A", "B", "C") gets flagged. ("Don Beer #1"
        # used to be the example, but a trailing number is now read as a pad.)
        import json, re
        data = open('ramp.json').read()
        data = re.sub(r'Don Beer Arena (\d)', lambda m: 'Don Beer ' + 'ABC'[int(m[1]) - 1], data)
        ctx2 = await b.new_context(timezone_id='America/Toronto')
        async def route(rt):
            u = rt.request.url
            if u.split('?')[0].endswith('/ramp.json'): return await rt.fulfill(status=200, content_type='application/json', body=data)
            if u.startswith('http://localhost'): return await rt.continue_()
            return await rt.abort()
        await ctx2.route('**/*', route)
        pg2 = await ctx2.new_page(); pg2.on('pageerror', lambda e: errs.append(str(e)))
        await pg2.clock.install(time='2026-12-03T12:00:00-05:00')
        await pg2.goto(f'http://localhost:{PORT}/'); await pg2.wait_for_timeout(2500)
        r = await pg2.evaluate("ringetteTodayCheck({ probe: false })")
        flagged = [x for x in r['problems'] if x['what'] == 'Pads not grouped']
        print('   ', [x['detail'][:120] for x in flagged])
        check(len(flagged) == 1 and 'Don Beer A' in flagged[0]['detail'] and 'Ajax' in flagged[0]['tournament'], 'Thursday check: flags "Don Beer A/B/C" as pads not grouped')
        check(not errs, 'no page errors')
        print('All checks passed' if not bad else f'{bad} check(s) failed')
        await b.close(); sys.exit(1 if bad else 0)
asyncio.run(main())
