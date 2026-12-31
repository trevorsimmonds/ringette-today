# "U16 B Winer- City of Ottawa Ringette Association" (Pierrefonds 2027, Fém U16 B)
# is Ottawa Ice U16B - Winer (409190): following Winer shows the Pierrefonds
# games, and the Thursday check no longer calls the name unmatched. Needs the
# real planitournoi.json from 2026-12-31 next to the app; app on port 8765.
import asyncio, json
from playwright.async_api import async_playwright
bad = 0
def check(ok, what):
    global bad
    print(('ok   ' if ok else 'FAIL ') + what); bad += not ok
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch()
        ctx = await b.new_context(viewport={'width': 390, 'height': 900}, timezone_id='America/Toronto')
        await ctx.route(lambda u: not u.startswith('http://localhost'), lambda r: r.abort())
        pg = await ctx.new_page(); errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
        await pg.clock.install(time='2027-01-06T08:00:00-05:00')
        await pg.goto('http://localhost:8765/#teams=409190'); await pg.wait_for_timeout(2500)
        cards = await pg.evaluate("() => [...document.querySelectorAll('main .card')].map(c => c.innerText.replace(/\\s+/g, ' '))")
        pf = [c for c in cards if 'Pierrefonds' in c]
        for c in pf: print('   ', c[:200])
        check(len(pf) >= 3, f'Winer follower sees the Pierrefonds games ({len(pf)})')
        res = await pg.evaluate("() => ringetteTodayCheck({ days: 10, probe: false })")
        hit = [x for x in res['problems'] + res['headsUp'] if 'Winer' in json.dumps(x)]
        for h in hit: print('    still:', json.dumps(h)[:250])
        check(not hit, 'Thursday check: "Winer- City of Ottawa Ringette Association" no longer unmatched')
        check(not errs, f'no page errors {errs}')
asyncio.run(main()); print('\n' + (f'{bad} failed' if bad else 'All checks passed'))
