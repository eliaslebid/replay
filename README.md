# SMC Replay — free FX bar-replay practice

A free, static, educational bar-replay backtesting tool for EURUSD (M5).
Reveal historical bars one at a time, mark up the chart (trend lines, rays,
zones/FVG boxes, fibs), place practice trades with a draggable SL/TP bracket,
and get honestly-priced results — spread and slippage included, stop-first on
ambiguous bars.

**Live:** https://eliaslebid.github.io/replay/

- 100% client-side — no backend, no accounts, no tracking. Historical bars are
  baked into `data/eurusd_5m.json` (Apr–Nov 2025, killzone-tagged).
- Charting by [KLineChart](https://github.com/klinecharts/KLineChart)
  (Apache-2.0, vendored in `js/`).
- Educational use only. Not financial advice.

## Run locally

Any static file server works:

```bash
python3 -m http.server 8080
# -> http://localhost:8080/
```

## Deploy (GitHub Pages)

Push this folder as a repo named `replay`, then enable Pages on the default
branch (root). The site appears at `https://<user>.github.io/replay/`.
