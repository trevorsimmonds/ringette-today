# FUN teams: "Nepean Ravens Fun 3-Gauthier" (Gatineau, Fém Novice C) is the
# NCRRL team Nepean Ravens FUN3 - Gauthier (409105), so following it shows
# the Gatineau games. "U16A Sirenko WORA" (club last) is West Ottawa Wild U16A - Sirenko. Also: the Thursday check no longer calls it unmatched.
# Run with the app served on port 8796 (or give the port); needs ramp.json and planitournoi.json.
import asyncio, sys
PORT = sys.argv[1] if len(sys.argv) > 1 else '8796'
from playwright.async_api import async_playwright
bad = 0
def check(ok, what):
    global bad
    print(('ok   ' if ok else 'FAIL ') + what); bad += not ok
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch()
        ctx = await b.new_context(timezone_id='America/Toronto')
        async def route(r):
            if r.request.url.startswith('http://localhost'): return await r.continue_()
            return await r.abort()
        await ctx.route('**/*', route)
        pg = await ctx.new_page(); await pg.clock.install(time='2026-12-02T20:00:00-05:00')
        await pg.goto(f'http://localhost:{PORT}/#teams=409105'); await pg.wait_for_timeout(2500)
        txt = await pg.evaluate("() => [...document.querySelectorAll('main .card, main article')].map(c=>c.innerText).join(' || ')")
        check(txt.count('Gatineau') >= 4 or txt.count('Branchaud') >= 2, 'Gauthier follower sees the Gatineau games')
        check('Vortex de Gatineau - Laurier' in txt, 'Thursday 6 PM game vs Vortex Laurier shown')
        await pg.goto(f'http://localhost:{PORT}/#teams=398274'); await pg.reload(); await pg.wait_for_timeout(2500)
        txt = await pg.evaluate("() => [...document.querySelectorAll('main .card, main article')].map(c=>c.innerText).join(' || ')")
        check('Orbite Boucherville' in txt and 'Rockets' in txt, 'West Ottawa U16A Sirenko follower sees 4-Cités games ("U16A Sirenko WORA")')
        r = await pg.evaluate("async () => JSON.stringify(await window.ringetteTodayCheck({probe:false}))")
        import json as J; rr = J.loads(r); flagged = J.dumps(rr['problems'] + rr['headsUp'])
        check('Fun 3-Gauthier' not in flagged, 'check no longer flags Fun 3-Gauthier')
        check('Sirenko' not in flagged, 'check no longer flags U16A Sirenko WORA')
        check('Kingston Ringette Tournament' in r, 'check still covers Kingston')
        await b.close()
    print('All checks passed' if not bad else f'{bad} check(s) failed'); sys.exit(1 if bad else 0)
asyncio.run(main())
