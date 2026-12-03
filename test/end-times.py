# Tournament games listed with end times that run past the next game on the
# same ice (Ajax 2026: every game "2 hours", a new game every hour). Uses the
# The app shows them as listed (the source is the truth) and the Thursday
# check flags them for the organizer. Uses the
# real ramp.json from 2026-11-27 with the app on a port (default 8796).
import asyncio, re, sys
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
        await pg.clock.install(time='2026-12-02T12:00:00-05:00')
        await pg.goto(f'http://localhost:{PORT}/#teams=401648'); await pg.wait_for_timeout(2500)
        cards = await pg.evaluate("[...document.querySelectorAll('main .card')].filter(c => /Ajax Pickering/.test(c.innerText)).map(c => c.querySelector('.time').innerText.replace(/\\s+/g, ' '))")
        print(cards)
        mins = []
        for c in cards:
            m = re.match(r'(\d+):(\d+) (AM|PM) – ~?(\d+):(\d+) (AM|PM)', c)
            if m:
                t = lambda h, mm, ap: (int(h) % 12 + (12 if ap == 'PM' else 0)) * 60 + int(mm)
                mins.append(t(*m.group(4, 5, 6)) - t(*m.group(1, 2, 3)))
        check(len(mins) == 4 and all(x == 120 for x in mins), f"Gorham's Ajax games shown as listed, two hours ({mins})")
        check(not any('~' in c for c in cards), 'listed end times not marked as estimates')
        r = await pg.evaluate("ringetteTodayCheck({ probe: false })")
        check(any(x['what'] == 'End times run into the next game' and 'Ajax' in (x['tournament'] or '') for x in r['headsUp']), 'Thursday check: heads-up for Ajax end times')
        check(not any(x['what'] == 'End times run into the next game' and 'Kingston' in (x['tournament'] or '') for x in r['headsUp']), 'Thursday check: nothing for Kingston (one-hour games)')
        check(not errs, 'no page errors')
        print('All checks passed' if not bad else f'{bad} check(s) failed')
        await b.close(); sys.exit(1 if bad else 0)
asyncio.run(main())
