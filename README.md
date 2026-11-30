# SMC Replay

Free, browser-based bar-replay practice for discretionary FX traders.

**Live:** https://smcreplay.app/ · **App:** https://smcreplay.app/app/

Reveal real historical bars one at a time, mark up the chart, place practice
market, limit and stop orders (several at once) with draggable brackets, take-profit
ladders and auto-breakeven, and get results priced the way a broker would price
them — spread paid on entry and exit, stops slipped, ambiguous bars resolved
against you.

- **6 instruments** — EURUSD, GBPUSD, AUDUSD, USDCAD, USDJPY, XAUUSD
- **2,918,904 M5 bars**, 1 Jan 2020 → 23 Jul 2026
- **5 timeframes** (M5/M15/H1/H4/D1), all folded from the M5 clock so a higher
  timeframe can never contain unseen future
- **Journal** with win rate, expectancy, profit factor, max drawdown, CSV export
- **100% client-side** — no backend, no account, no analytics, no third-party
  requests. The journal lives in `localStorage` and never leaves the browser.

## Layout

```
index.html            landing page          (hand-written)
app/                  the replay workspace  (hand-written)
about/ docs/ blog/ …  document pages        (generated — see below)
assets/css|js|fonts   styles, scripts, self-hosted webfonts
data/manifest.json    instrument registry
data/<SYM>/<YYYY-MM>.json   delta-encoded monthly M5 chunks
```

## Editing

The landing page and the app are plain HTML — edit them directly.

Every other page (about, docs, changelog, contact, the legal pages and the
research notes) is generated from a single template so that the header, footer
and navigation cannot drift apart. Content lives in `scripts/build_site.py` in
the research repo:

```bash
uv run python scripts/build_site.py   # regenerate the document pages
uv run python scripts/check_site.py   # verify every internal link resolves
```

The generated HTML is committed, so the published site needs no build step.

## Tests

```bash
npm ci
npm test                       # node --test 'tests/*.test.js' — unit and parity tests
npx playwright install chromium  # first run only
npx playwright test            # end-to-end tests against a local static server
```

`tests/parity.test.js` pins the JavaScript fill engine to
`smc_trading.backtest.execution` in the research repo on 40 fixture cases. If you
change `assets/js/fill.js` or `costs.js`, regenerate `tests/fixtures/parity.json` with `scripts/replay_parity_fixtures.py` in that
repo and keep the test green. CI (`.github/workflows/test.yml`) runs both suites on every push
and pull request.

## Rebuilding the data set

```bash
uv run python scripts/fetch_dukascopy.py   # download raw M1 into .cache/
uv run python scripts/build_replay_data.py --verify
```

`--verify` round-trips every encoded month back through the decoder and
cross-checks session tagging against the canonical `KillzoneFilter`, because a
silent timezone error there would poison killzone filtering without ever
looking wrong.

Bars are stored columnar and delta-encoded (~15–22 B/bar rather than ~46), which
keeps the whole six-instrument set at about 48 MB.

## Running locally

Any static file server:

```bash
python3 -m http.server 8099
# -> http://127.0.0.1:8099/
```

## Deploying

See [DEPLOY.md](DEPLOY.md). Short version: GitHub Pages from the repo root, with
a custom domain via `CNAME`. All internal links are relative, so the site works
both at `<user>.github.io/replay/` and at a domain root.

## Credits and licence

- Charting: [KLineChart](https://github.com/klinecharts/KLineChart) (Apache-2.0),
  vendored in `assets/js/`.
- Historical data: Dukascopy Bank SA public historical feed, aggregated to M5.
  Educational use only; not a real-time feed and not for commercial use.
- Fonts: IBM Plex Sans/Mono and Instrument Serif (SIL Open Font License),
  self-hosted so the site makes no third-party requests.

Educational tool. Not financial advice, not a broker. Trading carries risk of
loss.
