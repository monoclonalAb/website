# Let the koi follow a visit

## Purpose

Open Home in a fresh tab, wait for the opening and follow a link. The two fish should swim out of the full alphabet and stay in the left waves as you browse, without getting in the way of reading.

## Context

`public/js/preview.js` handles returning to Home. `public/js/waves.js` runs the two fields of characters on every page. `public/js/koi.js` supplies the two fish to the left field.

## Plan

1. Start the swim after the opening, not on hover. Remember the swim in this tab only.
2. Let the two fish move differently, changing from tiny scales to wave characters as they emerge. Keep them in the left gutter away from the text and the reading indicator on the right.
3. Check the opening, several links and Back on the local site. Check Escape, motion preferences and small screens. Run `make check`.

## Progress

- [x] (2026-12-13 10:31) Checked the opening and the shared wave fields.
- [x] (2026-12-13 10:43) Added the automatic entrance, the scales changing into punctuation and the shared swim.
- [x] (2026-12-13 10:46) Checked the motion, navigation, Back, Escape and the fallbacks. Updated the design notes and ran `make check`.

- [x] (2026-12-13 11:08) Kept the alphabet visible during each entrance, followed the spread of the links and separated name hover from the swim.
- [x] (2026-12-13 13:22) Checked that Back from Contents and the logo on Blog kept the pair swimming. Reloading Home started them in the letters again.

## Decision log

- (2026-12-13) Use the existing waves, not a floating pet or a replacement for native page navigation. Leave the right gutter alone so the reading indicator stays clear.
- (2026-12-13) Remember elapsed swim time and a random starting phase in session storage. A direct visit to a post should not start the Home effect. The original Escape shortcut was later removed at Eric’s request.

- (2026-12-13) Eric wanted the larger fish without a zoom or a change of course on hover. Turn them along the height of the paper instead. Only a completed entrance carries over to reading pages.
- (2026-12-13) Keep a pair that was already in the gutter visible on return to Home. Record whether they were there when the previous page closed, so reloading Home still plays the full entrance.

## Surprises

The clear margin around the letters left a visible gap at the first ASCII scales. Let the last few SVG scales fade across the gap as each matching wave character appears.

## Outcome

The pair enter through the lettering on a fresh Home and slow down in the left waves on reading pages. Returning with them continues the swim. Hover either line of the name to fade the grey letters and reveal water on both sides. The fish continue on their course. Checked Home at 1440px and 390px, and followed links to About, Contents, Blog and a post. The entrance and hover stay off on touch and with reduced motion or forced colours. Without storage the entrance still plays, but the fish cannot travel between pages.
