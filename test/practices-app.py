# Practices in the app (Settings → Show practices for favourite teams), with
# test/practices/practices-sample.json (built from the real club samples) plus
# one made-up practice after Lachapelle's Dec 13 game, and the repo's ramp.json.
#   python3 test/practices-app.py [port]   (the app served from the repo root)
import asyncio, json, sys
from playwright.async_api import async_playwright
PORT = sys.argv[1] if len(sys.argv) > 1 else '8796'
GORHAM, LACHAPELLE, GILL = '401648', '409206', '409207'
sample = json.load(open('test/practices/practices-sample.json'))
sample['practices'].append({'id': 'wora:9999001', 'start': '2026-12-13T20:15', 'end': '2026-12-13T21:15',
  'arena': 'Richmond Memorial Community Centre', 'teams': [{'id': None, 'name': 'West Ottawa - U19B - Gill'}], 'note': 'Full ice'})
bad = 0
def check(ok, what):
    global bad
    print(('ok   ' if ok else 'FAIL ') + what); bad += not ok

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch()
        for scheme in ['light', 'dark']:
            ctx = await b.new_context(viewport={'width': 390, 'height': 900}, timezone_id='America/Toronto', color_scheme=scheme)
            asked = []
            async def route(r):
                u = r.request.url
                if u.split('?')[0].endswith('/practices.json'):
                    asked.append(u); return await r.fulfill(status=200, content_type='application/json', body=json.dumps(sample))
                if u.startswith('http://localhost'): return await r.continue_()
                return await r.abort()
            await ctx.route('**/*', route)
            pg = await ctx.new_page(); errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
            await pg.clock.install(time='2026-12-06T12:00:00-05:00')
            await pg.goto(f'http://localhost:{PORT}/#teams={GORHAM},{LACHAPELLE}&favs={GORHAM},{LACHAPELLE}')
            await pg.wait_for_timeout(2500)
            if scheme == 'light':
                txt = await pg.inner_text('main')
                check('Practice' not in txt and not asked, 'off by default: no practices, practices.json not downloaded')
                # Turn it on in Settings
                await pg.click('[data-view=teams]')
                await pg.check('#practiceToggle'); await pg.wait_for_timeout(800)
                check(len(asked) == 1, 'turning it on downloads practices.json')
                await pg.click('[data-view=upcoming]'); await pg.wait_for_timeout(500)
            else:
                await pg.evaluate("localStorage.setItem('rt.showPractices','true')"); await pg.reload(); await pg.wait_for_timeout(2500)
            cards = await pg.query_selector_all('article.card.practice')
            texts = [await c.inner_text() for c in cards]
            gor = next((t for t in texts if 'Gorham' in t), '')
            lac = next((t for t in texts if 'Lachapelle' in t), '')
            if scheme == 'light':
                check(len(cards) == 2, f'only favourites\' practices shown ({len(cards)} cards)')
                check('7:15 PM' in gor and 'Cardel Recreation Complex - Matt Bradley' in gor and 'PRACTICE' in gor.upper(), 'Gorham practice: time, rink, Practice label')
                check('Shared ice · U12A - Mackey' in gor, 'Gorham: "Shared ice · U12A - Mackey" from the club note')
                check('Shared ice' in lac or 'Shared Practice with U19B - Gill' in lac, 'Lachapelle: shared-ice line')
                card = pg.locator('article.card.practice', has_text='Gorham')
                check(await card.locator('a.maplink').count() == 1, 'practice card has the Map link')
                check('AWAY' not in gor and 'HOME' not in gor and 'preview' not in gor.lower(), 'no away/home, no game preview')
                # Before/after on the practice card, from other practices on the same ice
                check('BEFORE' in gor.upper() and 'AFTER' in gor.upper(), 'practice card has before/after')
                # A game card shows the practice after it (Lachapelle Dec 13, 7 PM, Richmond)
                game = pg.locator('article.card:not(.practice)', has_text='Lachapelle').filter(has_text='Richmond Memorial').filter(has_text='Dec')  # by day heading below
                lg = [await c.inner_text() for c in await pg.query_selector_all('article.card:not(.practice)')]
                lach = next((t for t in lg if 'Lachapelle' in t and '7:00 PM' in t and 'Richmond' in t and 'Bonden' not in t), '')
                check('West Ottawa - U19B - Gill' in lach and 'Practice' in lach, 'game card: the practice on the ice after the game')
                # Rink popup includes practices
                await card.locator('button.arena').click(); await pg.wait_for_timeout(400)
                sub = await pg.inner_text('#rinkSub'); body = await pg.inner_text('#rinkPanes')
                check('practice' in sub and 'Gorham' in body, f'rink popup lists practices ("{sub}")')
                await pg.click('#rinkClose')
                # Results never show practices
                await pg.click('[data-view=results]'); await pg.wait_for_timeout(300)
                check(await pg.locator('article.card.practice').count() == 0, 'no practices in Results')
                # Turn it off again
                await pg.click('[data-view=teams]'); await pg.uncheck('#practiceToggle'); await pg.wait_for_timeout(300)
                await pg.click('[data-view=upcoming]'); await pg.wait_for_timeout(300)
                check(await pg.locator('article.card.practice').count() == 0, 'turning it off hides them')
                check(await pg.evaluate("localStorage.getItem('rt.practices')") is None, 'and forgets the downloaded practices')
            else:
                check(len(cards) == 2, 'dark mode: the setting is remembered')
                await pg.locator('article.card.practice', has_text='Gorham').screenshot(path='/tmp/practice-dark.png')
            if scheme == 'light':
                await pg.click('[data-view=teams]'); await pg.check('#practiceToggle'); await pg.click('[data-view=upcoming]'); await pg.wait_for_timeout(400)
                await pg.locator('article.card.practice', has_text='Gorham').screenshot(path='/tmp/practice-light.png')
            if scheme == 'light':
                # Two practices sharing the ice (same rink, same time): "Shared ice", not before/after.
                await pg.goto(f'http://localhost:{PORT}/#teams=409125&favs=409125'); await pg.reload(); await pg.wait_for_timeout(2000)
                lag = await pg.locator('article.card.practice', has_text='Lagrois').first.inner_text()
                check('Shared ice · West Ottawa Wild FUN3 - Sherban' in lag, 'shared ice found from the other team\'s practice at the same time')
                before = lag.split('BEFORE')[1].split('AFTER')[0] if 'BEFORE' in lag else lag.upper().split('BEFORE')[1].split('AFTER')[0]
                check('Sherban' not in before and 'Myers' in before, 'before = the practice before (Myers), not the one sharing the ice')
            check(not errs, f'{scheme}: no page errors {errs[:1]}')
            await ctx.close()
        await b.close()
    print('All checks passed' if not bad else f'{bad} check(s) failed'); sys.exit(1 if bad else 0)
asyncio.run(main())
