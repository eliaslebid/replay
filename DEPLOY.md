# Deploying, and what must be true before reapplying to TradingView

The site is currently written for the domain **`smcreplay.app`** — that is the
one assumption in here you have to either honour or change. It appears in
exactly four places:

| Where | What |
|---|---|
| `CNAME` | the domain GitHub Pages serves (create this file, see below) |
| `index.html` and generated pages | `<link rel="canonical">` and `og:url` |
| `robots.txt`, `sitemap.xml` | absolute URLs |
| `contact/`, `privacy/`, `terms/` | the `hello@smcreplay.app` address |

To use a different domain, edit `DOMAIN` in `scripts/build_site.py`, re-run it,
and update `index.html`, `robots.txt` and `sitemap.xml` by hand.

## 1. Domain and email (do this first)

1. Register the domain.
2. Point it at GitHub Pages. For an apex domain, four `A` records:
   `185.199.108.153`, `185.199.109.153`, `185.199.110.153`, `185.199.111.153`
   (and the matching `AAAA` records if you want IPv6). For `www`, a `CNAME` to
   `<user>.github.io`.
3. Add a file called `CNAME` at the root of this repo containing just the
   domain, e.g. `smcreplay.app`, and push it.
4. In the repo's **Settings → Pages**, set the custom domain and tick
   **Enforce HTTPS**. Certificate issuance takes a few minutes.
5. Set up email routing so **`hello@smcreplay.app` actually receives mail** —
   Cloudflare Email Routing works and is free. Send yourself a test message and
   confirm it arrives.

> Do not push a `CNAME` for a domain whose DNS is not live yet. GitHub will
> start serving the site at that hostname and the `github.io` URL will redirect
> to it, which takes the current demo offline until DNS resolves.

## 2. Publish

GitHub Pages, deploy from branch, root folder. Nothing to build — the HTML in
this repo is what gets served.

```bash
git add -A && git commit -m "…" && git push
```

Release checklist: before pushing, run `npm test` and `npx playwright test` here and
`uv run python scripts/build_site.py && uv run python scripts/check_site.py` in the
research repo (docs and changelog), then after the deploy open `/app/` and confirm every
script loads with no console errors.

Size of the repo as of 0.7.0 (6 December 2026, `phase4` branch, measured before the release
commit): `du -sh data` is **366M** (364.4 MiB of file contents in 1,009 files: the manifest,
504 M5 months at 65.7 MiB and 504 M1 months at 298.7 MiB; six instruments, 3,083,336 M5 bars
and 15,343,830 M1 bars, both with volume). `du -sh .git` is **159M** (2,523 loose objects, not
yet packed). A fresh `git clone` of the branch downloads a pack of about **128 MB** and checks
out 366 MB of data, so a clone now takes the M1 set with it (0.6.0: 67M of data, 48M of
`.git`). That is under GitHub Pages' 1 GB limit on a published site. Measure all three again after
the first deploy.

## 3. Before you reply to TradingView

The rejection said the site was "not developed enough" and asked for something
"fully accessible, interactive and contains comprehensive information about your
company and the project". Their published policy is stricter than that sentence
suggests:

> "At this time, we don't provide the Advanced Charts and the Trading Platform
> libraries for personal use, hobbies, studies, or testing. These licenses are
> only available to companies for use in public web projects and/or
> applications."

So the site being good is necessary but not sufficient. Checklist:

- [ ] **Custom domain live** with HTTPS, and the `github.io` URL redirecting to
      it. A `user.github.io/project/` URL reads as a hobby no matter what is on
      the page.
- [ ] **Business email working** on that domain, and used in the application.
- [ ] **A real legal entity.** Sole-proprietor registration is enough — you need
      a company name, a country and a registration number you can state
      truthfully. Then put it in the footer, in `about/` and in `terms/`.
      **Do not invent a team, an address or a headcount.** TradingView checks,
      and a fabricated detail ends the conversation permanently.
- [ ] Replace the "An independent research project…" line in the footer (in
      `scripts/build_site.py` and `index.html`) with the registered entity.
- [ ] **Reply in Pawel Milek's existing thread** rather than submitting a new
      form, so the history is attached.

Include in the reply: entity name, country and registration number; the new
URL; what the product does and who it is for; any usage numbers you have; where
Advanced Charts would be used; and confirmation that the TradingView attribution
will remain visible.

## 4. Honest read on timing

Traction is the strongest argument available, and it is the one thing that
cannot be produced in an afternoon. If the reply can wait, launch first, let
people use it, and reapply with real numbers. The current build is a genuine
product — six instruments, nearly seven years of one-minute bars, sixteen timeframes, indicators, layouts, a journal — but it has
been public for a day.

The tool now runs on TradingView Lightweight Charts (open source, Apache-2.0) with the
lightweight-charts-drawing plugin for the drawing tools. Advanced Charts would still buy
the complete TradingView toolbar, built-in indicators and layouts; it is an upgrade, not
a prerequisite.