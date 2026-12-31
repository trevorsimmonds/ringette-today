# Thursday check freshness: based on each job's last successful run (GitHub's
# public Actions API), not on when the data file last changed. GitHub answers
# are faked here; app on port 8765 (or give the port). --live also asks GitHub.
import asyncio, json, sys, re
from datetime import datetime, timedelta, timezone
from playwright.async_api import async_playwright
PORT = next((a for a in sys.argv[1:] if a.isdigit()), '8765')
bad = 0
def check(ok, what):
    global bad
    print(('ok   ' if ok else 'FAIL ') + what); bad += not ok
def iso(h): return (datetime.now(timezone.utc) - timedelta(hours=h)).strftime('%Y-%m-%dT%H:%M:%SZ')
async def run(b, ages, live=False):
    ctx = await b.new_context(timezone_id='America/Toronto'); seen = []
    async def route(r):
        u = r.request.url
        if u.startswith('http://localhost'): return await r.continue_()
        if live and u.startswith('https://api.github.com/'): seen.append(u); return await r.continue_()
        m = re.search(r'api\.github\.com/repos/trevorsimmonds/ringette-today/actions/workflows/([\w.]+)/runs\?status=success', u)
        if m and ages != 'down':
            seen.append(m[1]); h = ages.get(m[1])
            return await r.fulfill(status=200, content_type='application/json', headers={'Access-Control-Allow-Origin': '*'},
                                   body=json.dumps({'workflow_runs': [] if h is None else [{'created_at': iso(h + .1), 'updated_at': iso(h)}]}))
        return await r.abort()
    await ctx.route('**/*', route)
    pg = await ctx.new_page(); await pg.goto(f'http://localhost:{PORT}/'); await pg.wait_for_timeout(2000)
    r = await pg.evaluate("ringetteTodayCheck({ probe: false })"); await ctx.close()
    fresh = [x for x in r['problems'] + r['headsUp'] if x['tournament'] is None]
    for x in fresh: print('    ', 'PROBLEM ' if x in r['problems'] else 'heads-up', x['what'], '|', x['detail'][:120])
    return r, fresh, seen
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch()
        print('== every job ran recently')
        r, fresh, seen = await run(b, {'ramp.yml': .3, 'planitournoi.yml': 1, 'lerq.yml': 2, 'practices.yml': 1})
        check(not fresh, 'no freshness problems or heads-ups, even though ramp.json last changed days ago')
        check(sorted(seen) == ['lerq.yml', 'planitournoi.yml', 'practices.yml', 'ramp.yml'], f'one GitHub request per job {seen}')
        print('== GitHub skipped some runs')
        r, fresh, _ = await run(b, {'ramp.yml': 5, 'planitournoi.yml': 14, 'lerq.yml': 31, 'practices.yml': 2})
        w = {x['what']: x in r['problems'] for x in fresh}
        check(w.get('"Update RAMP schedules" job ran a while ago') is False, 'RAMP 5 h: heads-up')
        check(w.get('"Update Quebec tournaments" job isn\'t running') is True, 'Quebec 14 h: problem')
        check(w.get('"Update LERQ schedule" job ran a while ago') is False, 'LERQ 31 h: heads-up')
        check(len(fresh) == 3, 'practices 2 h: nothing')
        print('== no successful run at all')
        r, fresh, _ = await run(b, {'ramp.yml': None, 'planitournoi.yml': 1, 'lerq.yml': 1, 'practices.yml': 1})
        check(any('RAMP' in x['what'] and x in r['problems'] and 'never' in x['detail'] for x in fresh), 'RAMP never ran: problem')
        print('== GitHub unreachable')
        r, fresh, _ = await run(b, 'down')
        check(fresh and not [x for x in fresh if x in r['problems']], 'only heads-ups (file dates), no problems')
        check(all("Couldn't check" in x['what'] for x in fresh), 'says it could not check the job')
        if '--live' in sys.argv:
            print('== real GitHub')
            r, fresh, seen = await run(b, {}, live=True)
            check(len(seen) == 4, f'asked GitHub 4 times ({len(seen)})')
        print('\n' + (f'{bad} failed' if bad else 'All checks passed'))
asyncio.run(main())
