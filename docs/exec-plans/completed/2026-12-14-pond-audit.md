# Give the koi room to choose and keep Home usable

## Purpose

Follow up on the pond audit. Watch the two fish on Home, open a link during the reveal, and turn a phone sideways. Keep their ordinary stroke and the split alphabet.

## Context

`public/js/koi.js` steers the fish. `public/js/waves.js` draws both the water and the fish in one grid. `public/css/home.css` controls the curtain, word reveal and layout. The local artifact `2026-12-14-home-pond-audit` has the original measurements.

## Plan

1. Test destination and passing choices against the original twelve starts. Check the shape of the routes, whole fish clearance and splashes.
2. Fix the reveal, short screens and fallback typography. Test the shared grid at narrow widths. Check reading pages and reduced motion.
3. Compare depth separately. Record decisions in `docs/design.md`, update `scripts/check-docs.sh` and run `make check`.

## Progress

- [x] (2026-12-14 08:01) Checked the worktree and baseline. All 180 halfway crossings used the same two lanes.
- [x] (2026-12-14 08:17) Measured twelve three-minute swims and repeated drops. In the desktop replay 34 of 176 crossings went against the original circuit. No shared cells in 129,600 ordinary frames.
- [x] (2026-12-14 08:18) Checked the opening, keyboard, landscape and portrait phones, doubled root text, forced colours and reduced motion. Checked the footer switch on About, Blog, Back, Forward and Home.
- [x] (2026-12-14 08:21) Compared the depth trial for both fish. Checked the one-grid rule across all eighteen comparisons and replayed seven disturbance sequences per fish.

## Decision log

- Decision: keep depth out of the site until it earns a place in a matched comparison. The audit recommended trying it alone. (2026-12-14)

- Decision: keep the ordinary stroke and broad bank turns. Choose a different destination only across a clear middle. Fold fins and ease the existing sweep instead of moving fish sideways. (2026-12-14)
- Decision: put “still water” in reading footers, not over the pond. It uses the static gutters with live reading progress. (2026-12-14)

## Surprises

Two noses could pass cleanly while the forks shared a cell. The final check samples the marks of the whole fish, not just the spine. At 615px the red fish now takes about 87 cells instead of 50.

## Outcome

The clipped link text is clickable as it appears. Home fits a landscape phone, with a separate wrapping layout for enlarged text. The tab remembers the still reading gutters. The local audit compares the original and revised routes and layouts. The pair still mostly pass head-on; see the tech-debt tracker. The separate depth trial is case 02 in `2026-12-13-koi-responses`, not a new live behaviour. Check with `make check` and `make serve`.
