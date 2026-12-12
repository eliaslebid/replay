# SMC Replay

Free, browser-based bar-replay practice for discretionary FX traders.

**Live:** https://smcreplay.app/ · **App:** https://smcreplay.app/app/

Reveal real historical bars one at a time, mark up the chart, place practice
market, limit and stop orders (several at once) with draggable brackets, take-profit
ladders and auto-breakeven, and get results priced the way a broker would price
them — spread paid on entry and exit, stops slipped, ambiguous bars resolved
against you.

- **6 instruments** — EURUSD, GBPUSD, AUDUSD, USDCAD, USDJPY, XAUUSD
- **15,386,651 M1 bars and 3,091,915 M5 bars**, 1 Jan 2020 → 11 Dec 2026, Dukascopy
  bid prices; every M1 month folds exactly into its M5 month
- **A 1-minute clock** for new sessions (fills resolve on M1 bars); sessions and
  links from earlier versions stay on M5, and `clk=m5` forces M5
- **16 timeframes** (M1 to MN), all folded from the session's clock so a higher
  timeframe can never contain unseen future
- **Indicators** — Asia range, prior-day high/low, midnight open, fair value gaps,
  swings with BOS/MSS, EMA, VWAP — drawn from revealed bars only and pinned to the
  research detectors by fixtures
- **A DXY pane and SMT divergence** — the dollar index under the candles on the same
  time axis and clock, and a mark where the pair takes a swing while the index holds
  its matching extreme: which side was taken, how far the index stayed from its level,
  and a line that follows the held level until the index takes it; the drawing tools work
  on the index pane too, and what is drawn there stays with the index under every pair
- **Five TradingView indicators** — AG FX - Watermark, WICK.ED Fractals and three BTA
  Trading scripts (AM / PM, Sessions / Opens, Ranges), with their own inputs and a
  settings dialog; credits in `assets/js/THIRD-PARTY-NOTICES.txt`
- **An indicator legend** on every chart, after TradingView's — a row per indicator with
  its values at the crosshair, hide / show, settings, remove and a menu, and a chevron
  that folds the list
- **Layouts** of 1, 2 or 4 charts on one clock, with symbol, timeframe, crosshair and
  drawing sync
- **Journal** with win rate, expectancy, profit factor, max drawdown, CSV export,
  and per-trade notes, tags and chart snapshots
- **Named sessions**, each with its own balance, instruments, orders and journal;
  export and import as a JSON file
- **Several symbols per session** on one UTC clock
- **Prop-firm rules** (daily loss, max loss, profit target) ported from the research
  backtester's FTMO guard
- **Analytics page** — breakdowns, drawdown, Monte Carlo, MinTRL, and what-if
  simulators that re-run the fill engine
- **Strategy checklists** on the order ticket, reviewed rule by rule in the analytics
- **100% client-side** — no backend, no account, no analytics, no third-party
  requests. Sessions live in `localStorage` (snapshots in IndexedDB) and never leave
  the browser. The one exception is the optional Notion relay below.

## Layout

```
index.html            landing page          (hand-written)
src/landing/          the landing's walk into depth (three.js scene, generated score);
                      bundled into assets/js/depth.js by `npm run build`
app/                  the replay workspace  (hand-written)
app/sessions/         sessions page: create, export, import, strategies
app/analytics/        analytics page over every journal in the browser
about/ docs/ blog/ …  document pages        (generated — see below)
assets/css|js|fonts   styles, scripts, self-hosted webfonts
assets/js/            fill.js, costs.js (engine); orders.js (book, resolved per
                      symbol); sessions.js, store.js (named sessions, storage);
                      prop.js (prop rules); stats.js, sim.js, svgchart.js
                      (analytics); shots.js (snapshots); indicators.js (ports of
                      the research detectors); chartkit.js (the only file that
                      talks to the chart libraries); pane.js (one chart);
                      app.js and the page scripts (DOM)
data/manifest.json    instrument registry
data/<SYM>/<YYYY-MM>.json   delta-encoded monthly M5 chunks
data/<SYM>/m1/<YYYY-MM>.json   the same months at M1
```

## Editing

The landing page and the app are plain HTML — edit them directly.

The landing's words all live in `index.html`. With WebGL 2 and motion allowed,
`assets/js/landing.js` loads `assets/js/depth.js`, which stands the six rooms up
as a walk into depth; otherwise the same markup is a plain column (`?plain`
forces it). After editing `src/landing/`, run `npm run build` and commit the
bundle: an e2e test fails if `depth.js` is not what the source builds.

Every other page (about, docs, changelog, contact, the legal pages and the
research notes) is generated from a single template so that the header, footer
and navigation cannot drift apart. Content lives in `scripts/build_site.py` in
the research repo:

```bash
uv run python scripts/build_site.py   # regenerate the document pages
uv run python scripts/check_site.py   # verify every internal link resolves
```

The generated HTML is committed, so the published site needs no build step.

## Notion relay (local only)

The journal entry's *Send to Notion* button exists only when the research repo's API
serves this folder at `/replay/` on `localhost` and its relay (`src/smc_trading/api/replay.py`,
needs `NOTION_BACKTEST_DB_ID`) reports itself configured. The app makes no request for it
anywhere else. The API hides dotfiles and `node_modules`, `e2e`, `tests` and `test-results`
under that mount, and the relay refuses a request whose `Origin` is not localhost.

## Tests

```bash
npm ci
npm test                       # node --test 'tests/*.test.js' — unit and parity tests
npx playwright install chromium  # first run only
npx playwright test            # end-to-end tests against a local static server
```

`tests/prop.test.js` and `tests/stats.test.js` pin the prop rules (`FTMOGuard`) and
`minTRL` to the research repo's Python; their fixtures (`tests/fixtures/prop.json`,
`stats.json`) come from the same script as the fill fixtures. `tests/parity.test.js` pins the JavaScript fill engine to
`smc_trading.backtest.execution` in the research repo on 60 fixture cases (the last 20 on
M1 bars). `tests/indicators.test.js` holds `assets/js/indicators.js` to
`tests/fixtures/indicators.json`, written from the research detectors by
`scripts/replay_indicator_fixtures.py`. If you
change `assets/js/fill.js` or `costs.js`, regenerate `tests/fixtures/parity.json` with `scripts/replay_parity_fixtures.py` in that
repo and keep the test green. CI (`.github/workflows/test.yml`) runs both suites on every push
and pull request.

## Rebuilding the data set

```bash
uv run python scripts/fetch_dukascopy.py   # download raw M1 into .cache/
uv run python scripts/build_replay_data.py --verify            # the M5 months and the manifest
uv run python scripts/build_replay_data.py --tf 1m --verify    # the M1 months, folded against M5
```

`scripts/refresh_replay_data.sh` runs the lot. The M1 build refuses to finish unless every
M1 month, folded onto the five-minute grid, is exactly the shipped M5 month. `--m1-start`
cuts the M1 set (a month boundary, such as `2023-01-01`) if the data folder grows too large.

`--verify` round-trips every encoded month back through the decoder and
cross-checks session tagging against the canonical `KillzoneFilter`, because a
silent timezone error there would poison killzone filtering without ever
looking wrong.

Bars are stored columnar and delta-encoded (~15–22 B/bar rather than ~46), which
keeps the M5 set at about 66 MB and the whole six-instrument set, M1 included, at about
366 MB (`du -sh data`).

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

- Charting: [TradingView Lightweight Charts™](https://www.tradingview.com/) 5.3.0
  (Apache-2.0, Copyright © 2025 TradingView, Inc.) and
  [lightweight-charts-drawing](https://github.com/deepentropy/lightweight-charts-drawing) 0.11.2
  (MIT), both vendored in `assets/js/` with their notices in
  `assets/js/THIRD-PARTY-NOTICES.txt`. `assets/js/chartkit.js` is the only file that
  talks to either.
- Historical data: Dukascopy Bank SA public historical feed, one-minute bid candles and
  the M5 bars aggregated from them.
  Educational use only; not a real-time feed and not for commercial use.
- Fonts: IBM Plex Sans/Mono and Instrument Serif (SIL Open Font License),
  self-hosted so the site makes no third-party requests.

Educational tool. Not financial advice, not a broker. Trading carries risk of
loss.
