# Remove arrows from link labels

## Purpose

Every link tells you where it goes in words alone, without an arrow glyph. Open a blog post and the top line reads “back to blog” and “subscribe by email”; the footer reads “back to top”; the index pagination reads “previous” and “next”; a post's previous/next links do the same; the emails read “read it” and “yes, email me”. The site feels calmer and the labels match the rest of the copy, which uses words everywhere else.

## Context

Arrows live in text written by `build.sh` and in the email templates, not in Eric's prose. `build.sh` builds each reading page: the footer in `reading_end`, the top line and previous/next links in the per-post function, and the index pagination row in `pagination`. `public/js/page-fit.js` rewrites the pagination row when it fits more entries to the screen, so its markup must match `build.sh` exactly. `public/css/subscribe.css` has one rule that exists only to keep the subscribe arrow out of the link underline. `docs/design.md` describes each of these labels and must change with the code.

The arrows found by searching `build.sh`, `pages/`, `public/js/`, `public/css/`, `emails/` and `content/` for `↑ ↓ ← →`:

| Where | Current label | Proposed label | Source |
| --- | --- | --- | --- |
| Post top-left back link (blog and Leetcode) | `← blog`, `← leetcode` | `back to blog`, `back to leetcode` | `build.sh` |
| Post top-right subscribe link | `subscribe by email ↓` | `subscribe by email` | `build.sh` |
| Reading page footer | `back to top ↑` | `back to top` | `build.sh` |
| Index pagination ends (active and inactive) | `← previous`, `next →` | `previous`, `next` | `build.sh`, `public/js/page-fit.js` |
| Post bottom previous/next labels | `← previous`, `next →` | `previous`, `next` | `build.sh` |
| Emails (HTML and plain text) | `read it →`, `yes, email me →` | `read it`, `yes, email me` | `emails/post.html`, `emails/post.txt`, `emails/confirm.html`, `emails/confirm.txt` |

`pages/blog.html`'s “subscribe by email” already has no arrow. No arrows appear in `content/`, so Eric's writing is untouched. The `→` in code comments is documentation, not copy, and stays except where a comment quotes a label being changed.

## Plan

1. **Capture the before.** With `make serve`, screenshot a blog post's top line, the footer, the bottom previous/next links, the pagination row on `/blog/page/2`, and `/blog` at 1440px and 390px. Keep these outside the repository (in `/tmp`).
2. **Change the labels in `build.sh`.** Replace the six labels above, keeping the existing `rel="prev"`/`rel="next"`, `aria-label`s and wrapping elements where they still do layout work. Drop the `<span aria-hidden="true">` wrappers that held only the arrow. Update the nearby comments that mention arrows or page-fit rewriting.
3. **Keep the JavaScript pagination in step.** Change the same labels and remove the same arrow spans in `public/js/page-fit.js`, so switching pages with JavaScript writes the same markup as the build. Check the inactive (muted, non-focusable) ends too.
4. **Adjust CSS and email templates.** In `public/css/subscribe.css`, delete the `.meta-row a span` rule and update the header comment now that no arrow needs to stay outside the underline. Check that `.meta-row`, the pagination's equal-width ends and `.post-nav`'s right alignment still look right without the arrow widths. Change the four email files; keep the HTML and text versions saying the same thing.
5. **Update the docs.** In `docs/design.md`, change the quoted labels in the reading-page layout, index pagination, previous/next, sign-up and emails paragraphs. Search the code comments for stale `← blog` / `back to top ↑` quotes and update them.
6. **Verify.** Run `make check`. Then with `make serve` compare the same pages at 1440px and 390px from step 1, including a page flip with and without JavaScript, a Leetcode post for “back to leetcode”, and both emails as plain text and HTML. Confirm no `↑ ↓ ← →` remains in site copy outside comments, and that no link lost its underline, focus ring or 44px tap target.
7. **Finish.** Tick the steps, write the Outcome, move this file to `docs/exec-plans/completed/` in the same change. Commit only if Eric asks.

## Progress

- [x] (2026-12-23 20:30) Change the labels and markup in `build.sh`.
- [x] (2026-12-23 20:30) Mirror the pagination change in `public/js/page-fit.js`.
- [x] (2026-12-23 20:30) Update `public/css/subscribe.css` and the four email files.
- [x] (2026-12-23 20:31) Update `docs/design.md` and stale code comments.
- [x] (2026-12-23 20:34) Run `make check` and check the pages at 1440px and 390px.
- [x] (2026-12-23 20:36) Write the Outcome and move the plan to completed.

## Decision log

- Decision: the post back link reads “back to blog” (and “back to leetcode”), lower case to match the site. Why: Eric asked for “back to *blog*” (2026-12-23).
- Proposal, to confirm with Eric: remove the arrows from every label in the table, including pagination, post previous/next and the emails, not only the post back link, subscribe and back-to-top. Why: they are the same kind of decorative glyph and the words already carry the direction (2026-12-23). Confirmed by Eric (2026-12-23).
- Decision: skip before screenshots and inspect only the finished pages at 1440px and 390px. Why: the change replaces text and arrow spans only, and the after screenshots confirmed the spacing, underlines and layout (2026-12-23).

## Surprises

- The post bottom previous/next labels sit above the email sign-up section, not at the very foot of the page; the footer's “back to top” is below the comments form.

## Outcome

All six arrow labels are gone from site copy and emails: posts read “back to blog” / “back to leetcode” and “subscribe by email”, the footer reads “back to top”, pagination and post navigation read “previous” and “next”, and emails read “read it” and “yes, email me”. The arrow-only CSS rule was removed, `public/js/page-fit.js` writes the same markup as `build.sh`, and `docs/design.md` matches. `make check` passes and the pages look right at 1440px and 390px in dark mode, with no console errors. Only `→` glyphs in code comments remain.
