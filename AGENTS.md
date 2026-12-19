# Agent guide

Eric Zheng's personal site. It is small on purpose: keep changes small, and prefer deleting code to adding it.

This file is a map. The repository is the record: anything not written down in it is invisible to the next agent. Read only what your task needs.

## Map

- [ARCHITECTURE.md](ARCHITECTURE.md): how a page gets built, where the code for each page lives, and the invariants.
- [docs/design.md](docs/design.md): the design system, and where each design lives in Paper.
- [docs/writing.md](docs/writing.md): how posts, Leetcode entries, changelog entries, photos and friends are published.
- [docs/plans.md](docs/plans.md): when to write an execution plan, and its format. Plans live in `docs/exec-plans/`.
- [docs/exec-plans/tech-debt-tracker.md](docs/exec-plans/tech-debt-tracker.md): known problems nobody is fixing yet.
- `.agents/skills/doc-gardening/`: finds docs that no longer match the code, and fixes them.

## Before you start

- Check `git status` and preserve work you didn't make. Keep related changes in the current worktree unless Eric asks for another one. Keep related homepage changes in the current worktree unless Eric asks to split them.
- UI work: read [docs/design.md](docs/design.md). Designs live in Paper; use Paper for design work, never Penpot.
- **One ASCII grid, even in mock-ups.** New artwork replaces wave characters in their cells. Use the water renderer, never a separate overlay, finer grid or smaller type. See “Working in Paper” in [docs/design.md](docs/design.md) for the reusable mock-up.
- You need pandoc and shellcheck (`brew install pandoc shellcheck`); photos and book covers also need ImageMagick. `make serve` and `make check` also run Node (`brew install node`), and `make comments` jq, which recent macOS has.
- On Linux (a cloud agent, say), use the pinned pandoc, as CI does, so the build writes the same HTML as Vercel's: `scripts/install-pandoc.sh`, then `PATH="$PWD/.pandoc/bin:$PATH" make check`.

## Rules

- **Eric's words.** Copy comes from Eric or the Paper boards. Don't paraphrase it, and don't invent taglines, descriptions, summaries or biography.
- **Bash, HTML, CSS and JavaScript.** `build.sh` and pandoc build the site; there is no framework, npm or package.json. Eric moved the site off Next.js on purpose: don't bring back a framework, bundler or package manager. Code that runs on a server goes in the Vercel Functions in `api/`, in JavaScript using only Node's built-ins (Vercel can't run bash), and sends email only through Resend's HTTPS API. Comments are for blog posts only: Eric took them off the birthday page.
- **HTML and CSS first.** JavaScript runs only from `public/js/waves.js` (the waves and the koi's progress in this tab), `public/js/willow.js` (Home’s willow reflection, sampled by the waves), `public/js/preview.js` (skips the curtain on transitions back to Home or when returning with the koi), `public/js/koi.js` (two koi that swim out of the alphabet after the opening and follow the reader in the left waves), `public/js/page-fit.js` (fits as many index entries as the screen holds on each page, and opens an old link to a changelog entry on the page it has moved to), `public/js/page-jump.js` (the page-number field), `public/js/fade-out.js` (the fade-out of About's photo sheet and a book picked on /books, and the sheet opening again as it first did) and `public/js/comments.js` (fetches and shows a blog post's approved comments, and after a send the reader's own, waiting). Add a script only when unavoidable.
- **Portable scripts.** `build.sh` and `scripts/` run on macOS (bash 3.2, BSD awk and sed) and on Linux (bash 5, GNU awk) for Vercel and CI, and must build the same site on both. No associative arrays, `mapfile`, `find`, `xargs` or GNU-only flags.
- **Native browsing.** Plain links, native scrolling, history and zoom. No scroll libraries, smooth scrolling, pagers, scrollspy or drawers.
- **Markdown is data.** No MDX, raw HTML or runtime authoring services; readers' comments on blog posts and sign-ups are the only things written at runtime, and they're plain text, never HTML.
- **Accessible.** Semantic HTML, one `h1` per page, visible focus, keyboard access, readable without JavaScript, and motion that stops for reduced motion.
- **No new dependencies** without a concrete need.
- Commit only when asked. Never push or deploy.
- **Pull requests.** Match Eric's own PRs (#9 on): a sentence-case title, and a description of one simple sentence, like "added /books page". No summaries, test notes or footers.

## Run with care

[docs/writing.md](docs/writing.md) speaks to Eric. The commands in it that reach readers are his to run.

- `make announce` emails every subscriber. Don't run it unless Eric asks, even with `PREVIEW=1`, which still sends real email through Resend.
- `make comments` and `make subscribers` show readers' names and email addresses, and `make comments` approves and deletes their comments. Use `PREVIEW=1`, which works on the test data, unless Eric asks.
- `.env.local` holds the live site's keys. Never print its values or paste them anywhere.
- `make serve` uses port 4000, and first stops any `make serve` already there, which may be Eric's. `lsof -iTCP:4000 -sTCP:LISTEN` shows one. If it's running from this checkout, use it: it rebuilds on every save. Otherwise ask Eric before starting yours.
- Stop a server you started by its PID, never by a name pattern like `pkill -f`, which can stop Eric's.
- Vercel's preview deployments and build logs need Eric's Vercel login, so curl and headless browsers get a sign-in page. Ask Eric to check a preview.

## Done means

`make check` passes: shellcheck, a syntax check of the functions in `api/`, `make docs` (which checks the docs against the code) and a build. For visual changes, also look at the affected pages at 1440px and 390px wide (`make serve`) and compare them with Paper. Headless Chrome won't make a window narrower than 500px, so check 390px by loading the page in a 390px-wide iframe.

If your change makes a doc wrong, fix the doc in the same change. When Eric corrects something an agent did, write the rule where the next agent will look, and if a script could check it, add the check to `scripts/check-docs.sh`.
