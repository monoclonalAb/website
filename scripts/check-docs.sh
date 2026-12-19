#!/usr/bin/env bash
# make docs: checks the agent docs (AGENTS.md, ARCHITECTURE.md, README.md,
# docs/ and .agents/skills/) against the repository, so they can't quietly go
# stale. Every failure says what to do about it.
set -uo pipefail
export LC_ALL=C
cd "$(dirname "$0")/.." || exit 1

problems=$(mktemp)
trap 'rm -f "$problems"' EXIT
fail() { printf -- '- %s: %s\n' "$1" "$2" >>"$problems"; }

# Tracked and new files; ignored ones (out/, .pandoc/) are left out.
files=$(git ls-files --cached --others --exclude-standard | while IFS= read -r file; do
  [[ -e $file ]] && printf '%s\n' "$file"
done)
docs=$(grep -E '^((AGENTS|ARCHITECTURE|README)\.md|docs/.+\.md|\.agents/skills/.+\.md)$' <<<"$files")
# Top-level folders, and files at the top: what a path in a doc can start with.
tops=$( (sed -n 's#/.*##p' <<<"$files"; grep -v / <<<"$files") | sort -u)

# A doc's inline code, its fenced code, and the link targets in its prose.
# Fences open and close with ``` or ~~~ at the start of a line.
read_doc() {
  awk -v want="$2" '
    /^(```|~~~)/ {
      if (!fence) { fence = substr($0, 1, 3); next }
      if (index($0, fence) == 1) { fence = ""; next }
    }
    fence { if (want == "fences") print; next }
    want == "spans" {
      line = $0
      while (match(line, /`[^`]+`/)) { print substr(line, RSTART + 1, RLENGTH - 2); line = substr(line, RSTART + RLENGTH) }
    }
    want == "links" {
      line = $0; gsub(/`[^`]+`/, "", line)
      while (match(line, /\]\([^) ]+\)/)) { print substr(line, RSTART + 2, RLENGTH - 3); line = substr(line, RSTART + RLENGTH) }
    }' "$1"
}

# Inline code that names something in the repository, like `build.sh` or
# `public/js/waves.js`: it starts with a top-level folder or file, or it looks
# like a path (lib/, app/page.tsx) even though that folder has gone.
paths_in() {
  local span looks_like_path='^[A-Za-z0-9_.-]+/([^/]+/)*([^/]*\.[a-z0-9]+)?$'
  while IFS= read -r span; do
    [[ -n $span && $span != *[[:space:]]* ]] || continue
    if grep -qxF -- "${span%%/*}" <<<"$tops" || [[ $span =~ $looks_like_path && $span != *:* ]]; then
      printf '%s\n' "$span"
    fi
  done
}

# A regular expression for every file a mention names: `pages/{blog,about}.html`
# names two; `<slug>` stands for any one folder or file name; a folder names
# everything in it.
pattern() {
  awk -v s="${1%/}" 'BEGIN {
    for (i = 1; i <= length(s); i++) {
      c = substr(s, i, 1)
      if (c == "<") { i = index(substr(s, i), ">") + i - 1; out = out "[^/]+" }
      else if (c == "{") { out = out "("; depth++ }
      else if (c == "}") { out = out ")"; depth-- }
      else if (c == "," && depth) out = out "|"
      else if (index(".[]()*+?^$|\\", c)) out = out "\\" c
      else out = out c
    }
    print "^" out "(/|$)"
  }'
}

# 1. Every path a doc names exists. Plans come and go, so mentions of
# docs/exec-plans/ are left alone, and completed plans are history: they may
# name files that have since gone. out/ and .pandoc/ are made by the build.
while IFS= read -r doc; do
  [[ $doc == */completed/* ]] && continue
  while IFS= read -r mention; do
    [[ $mention == docs/exec-plans/* || $mention == out/* || $mention == .pandoc/* ]] && continue
    grep -qE -- "$(pattern "$mention")" <<<"$files" ||
      fail "$doc" "\`$mention\` doesn't exist. Point it at where that code lives now, or delete the sentence if the thing is gone."
  done < <(read_doc "$doc" spans | paths_in)
done <<<"$docs"

# 2. Every relative link resolves.
while IFS= read -r doc; do
  while IFS= read -r link; do
    [[ $link =~ ^([a-zA-Z]+:|#|/) ]] && continue
    target=$(dirname "$doc")/${link%%#*}
    target=${target#./}
    while [[ $target == *[^.]/../* || $target == ../* ]]; do target=$(sed -E 's#[^/]+/\.\./##' <<<"$target"); done
    awk -v target="${target%/}" '$0 == target || index($0, target "/") == 1 { found = 1; exit } END { exit !found }' <<<"$files" ||
      fail "$doc" "the link to $link is broken. Fix it, or remove it."
  done < <(read_doc "$doc" links)
done <<<"$docs"

# 3. Every make command a doc shows is a target in the Makefile.
targets=$(sed -nE 's/^([a-z][a-z-]*):.*/\1/p' Makefile)
while IFS= read -r doc; do
  { read_doc "$doc" spans; read_doc "$doc" fences; } | grep -oE '(^|[^a-z-])make [a-z][a-z-]*' | sed 's/.*make //' | sort -u |
    while IFS= read -r target; do
      grep -qxF "$target" <<<"$targets" ||
        fail "$doc" "\`make $target\` isn't a target in the Makefile. Use the target's current name, or drop the command."
    done
done <<<"$docs"

# 4. ARCHITECTURE.md's code map covers every code file. Only the map counts:
# the prose mentions folders, which would cover everything in them.
code_map=$(awk '/^## Code map$/ { on = 1; next } /^## / { on = 0 } on' ARCHITECTURE.md)
[[ -n $code_map ]] || fail ARCHITECTURE.md 'put the code map under "## Code map".'
# shellcheck disable=SC2016 # the backticks are Markdown's, not the shell's
mapped=$(grep -oE '`[^`]+`' <<<"$code_map" | tr -d '`' | paths_in | while IFS= read -r mention; do pattern "$mention"; done)
grep -E '^(build\.sh|Makefile|vercel\.json|api/.+|scripts/.+|pages/.+|public/(css|js)/.+)$' <<<"$files" | while IFS= read -r file; do
  while IFS= read -r regex; do
    [[ -n $regex ]] && grep -qE -- "$regex" <<<"$file" && continue 2
  done <<<"$mapped"
  fail ARCHITECTURE.md "the code map doesn't cover \`$file\`. Add it, or its folder, with a few words on what it does."
done

# 5. JavaScript runs only from the files AGENTS.md lists, and pages carry no
# scripts of their own (structured data, application/ld+json, is not a script).
allowed=$(read_doc AGENTS.md spans)
grep -E '^public/js/' <<<"$files" | while IFS= read -r file; do
  grep -qxF "$file" <<<"$allowed" ||
    fail "$file" "is JavaScript, but AGENTS.md doesn't list it. Do it in HTML and CSS if you can; if it can only work with JavaScript, add the file to the list in AGENTS.md."
done
grep -E '^pages/' <<<"$files" | while IFS= read -r file; do
  grep -E '<script|[[:space:]]on[a-z]+=' "$file" | grep -qv 'application/ld+json' &&
    fail "$file" "has a script or an on…= handler. Put JavaScript in a file in public/js/ that AGENTS.md lists."
done

# 6. AGENTS.md stays a short map, and every doc can be reached from it.
lines=$(wc -l <AGENTS.md | tr -d ' ')
((lines <= 100)) || fail AGENTS.md "is $lines lines; keep it to 100 or fewer. It's a map: move the detail into ARCHITECTURE.md or docs/ and link to it."
reached=AGENTS.md
queue=AGENTS.md
while [[ -n $queue ]]; do
  doc=${queue%%$'\n'*}
  [[ $queue == *$'\n'* ]] && queue=${queue#*$'\n'} || queue=
  while IFS= read -r link; do
    target=$(dirname "$doc")/${link%%#*}
    target=${target#./}
    while [[ $target == *[^.]/../* || $target == ../* ]]; do target=$(sed -E 's#[^/]+/\.\./##' <<<"$target"); done
    if [[ $target != *.md ]] || ! grep -qxF "$target" <<<"$docs" || grep -qxF "$target" <<<"$reached"; then continue; fi
    reached+=$'\n'$target
    queue+=${queue:+$'\n'}$target
  done < <(read_doc "$doc" links)
done
grep -E '^docs/' <<<"$docs" | grep -vE '^docs/exec-plans/(active|completed)/' | while IFS= read -r doc; do
  grep -qxF "$doc" <<<"$reached" ||
    fail "$doc" "can't be reached from AGENTS.md. Link it from AGENTS.md or a doc it links to, or delete it."
done

# 7. Plans keep their record, and finished ones leave active/.
grep -E '^docs/exec-plans/(active|completed)/' <<<"$docs" | while IFS= read -r plan; do
  for section in Progress "Decision log"; do
    grep -qE "^## ${section}[[:space:]]*$" "$plan" || fail "$plan" "add a \"## $section\" section (see docs/plans.md)."
  done
  done_steps=$(grep -cE '^[[:space:]]*- \[x\]' "$plan")
  open_steps=$(grep -cE '^[[:space:]]*- \[ \]' "$plan")
  if [[ $plan == */active/* ]] && ((done_steps > 0 && open_steps == 0)); then
    fail "$plan" "every step is ticked. Write the Outcome and move the plan to docs/exec-plans/completed/."
  fi
  if [[ $plan == */completed/* ]] && ! awk '/^## Outcome[[:space:]]*$/ { on = 1; next } on && /^#/ { exit 1 } on && /[^[:space:]]/ { found = 1; exit } END { exit !found }' "$plan"; then
    fail "$plan" 'a completed plan needs an "## Outcome": what shipped, what didn'\''t, and why.'
  fi
done

# The four words on Home must have a destination, not just a page fade.
rules=$(tr -d '[:space:]' <public/css/site.css | tr '}' '\n')
while IFS= read -r word; do
  grep -Eq "href=\"/$word\".*view-transition-name:$word(;|$)" <<<"$rules" ||
    fail public/css/site.css "Keep the shared transition name for $word (docs/design.md)."
done < <(sed -nE 's|.*class="link" href="/([a-z]+)".*|\1|p' pages/index.html)

# 8. Home opens on full lines, not the gaps left by the name and links.
awk '
  /class="plain"/ { plain = 1; next }
  /<\/div>/ { plain = 0 }
  plain && /<span>/ {
    gsub(/<\/?span>/, "")
    gsub(/[[:space:]]/, "")
    n = split($0, lines, "<br>")
    for (i = 1; i <= n; i++) if (length(lines[i]) < 4) exit 1
    gsub(/<br>/, "")
    letters = letters $0
  }
  END {
    capitals = "ABCDEFGHIJKLMNOPQRSTUVWXYZ"
    if (letters != (capitals capitals tolower(capitals))) exit 1
  }
' pages/index.html || fail pages/index.html 'Keep the capitals on both curtains and the lowercase alphabet on the cover, at least four letters a line (docs/design.md).'

if grep -q 'class="lower".*--start:' pages/index.html; then
  fail pages/index.html 'Keep the four link reveals in sync. Set --start once on .lower in public/css/home.css.'
fi

# The row delays read one easing curve backwards. A straight stretch in
# the middle, or a non-zero starting or ending speed, breaks that match.
if ! grep -Fq 'animation: move-edge var(--sweep) cubic-bezier(var(--x1), 0, var(--x2), 1)' public/css/home.css ||
  ! awk '/^@keyframes move-edge /,/^}/ { if (/%[[:space:]]*\{/) exit 1 }' public/css/home.css; then
  fail public/css/home.css 'Keep one continuous curve per curtain pass, shared with the letters (docs/design.md).'
fi

# Hit-test the clipped word during the reveal, not an invisible rectangle.
if grep -q 'block-clicks' public/css/home.css ||
  ! awk '/^\.word \{/,/^}/ { if (/pointer-events: auto/) ok = 1 } END { exit !ok }' public/css/home.css ||
  ! grep -Fq '@container (width < 11.5em)' public/css/home.css; then
  fail public/css/home.css 'Keep visible links live during the reveal. Stack them when the split no longer fits (docs/design.md).'
fi

# 9. Pointer strokes leave a wake. The row itself sends the hover ripple.
if grep -Fq 'halfWidth < 300' public/js/waves.js ||
  ! grep -Fq 'class="still-water" hidden' build.sh ||
  ! grep -Fq 'sessionStorage.getItem("waves.still")' public/js/waves.js; then
  fail public/js/waves.js 'Grow the grid gradually and remember the reading-page stills in this tab (docs/design.md).'
fi
if ! grep -q 'pointermove' public/js/waves.js || grep -Fq 'this.hover' public/js/waves.js; then
  fail public/js/waves.js 'Follow the pointer without a second push when it stops (docs/design.md).'
fi
grep -Fq 'const WAKE_MS = 4500;' public/js/waves.js ||
  fail public/js/waves.js 'Give pond wakes time to fade before clearing idle water at 4.5 seconds (docs/design.md).'
if ! grep -Fq 'newStroke: overType' public/js/waves.js || ! grep -Fq '!point.newStroke' public/js/waves.js; then
  fail public/js/waves.js 'Break the pointer wake over the letters on Home instead of joining it across the type (docs/design.md).'
fi
if ! grep -Fq 'left < before.left && right > before.right' public/js/waves.js ||
  ! grep -Fq 'pressType(rect.left, rect.right' public/js/waves.js ||
  ! grep -Fq 'pressType(x1, x2, (row.top + row.bottom)' public/js/waves.js; then
  fail public/js/waves.js "Use the opening ripple at both ends of a spreading link row, not at the pointer (docs/design.md)."
fi

if grep -Eq 'function sail\(|boatFrom|const afloat =' public/js/waves.js; then
  fail public/js/waves.js 'Keep the dark water around the links free of the paper boat (docs/design.md).'
fi

# Only the koi, name ink and keyboard focus can tint Home’s water red.
if ! grep -Fq 'row.querySelector(".link:focus-visible")' public/js/waves.js ||
  ! grep -Fq 'focusInk(x + left, drawY + top, highlight)' public/js/waves.js ||
  ! grep -Fq '.link:focus-visible .word::after' public/css/home.css; then
  fail public/js/waves.js 'Keep the red ripple for keyboard focus and mark the first letter even without waves (docs/design.md).'
fi
if ! awk '
  /if \(swell &&/,/renderer\.draw\(/ {
    if (/accentRGB/ && !/pondReds|mix\(rgb\[k\], accentRGB\[k\], tint\)/) exit 1
  }
' public/js/waves.js; then
  fail public/js/waves.js 'Keep the opening and hover ripples free of red (docs/design.md).'
fi

# The gutters crop Home's wake. Don't scale it down or split the water.
if ! grep -Fq 'water.advance(waveTime, fullColumns * 2,' public/js/waves.js ||
  ! awk '/if \(surface && !hasMark\)/,/let cellInk/ { if (/home/) exit 1 }' public/js/waves.js; then
  fail public/js/waves.js "Use Home's full-width, full-strength pointer wake on every page (docs/design.md)."
fi

# The red reading bar pushes every column, not just a point at the edge.
if ! grep -Fq 'barFrom: { x, y: before * height, width }' public/js/waves.js ||
  ! grep -Fq 'point.barFrom.width / pitchX' public/js/waves.js ||
  ! grep -Fq 'col - Math.max(x, Math.min(col, right))' public/js/waves.js; then
  fail public/js/waves.js 'Spread the scroll ripple across the whole right gutter (docs/design.md).'
fi

# Chrome can check the incoming page before applying an external opt-in.
if ! awk '
  /<style>@media \(prefers-reduced-motion: no-preference\).*@view-transition.*navigation: auto/ { opt = 1 }
  /^\$css\$js/ && opt { early = 1 }
  END { exit !early }
' build.sh; then
  fail build.sh 'Opt in to native page transitions before loading the stylesheets (docs/design.md).'
fi

# Don't hold an outgoing still over the running waves while the words move.
for side in left right; do
  if ! grep -Eq "view-transition-old\\(wave-$side\\)[^{]*\\{.*display:none" <<<"$rules" ||
    ! grep -Eq "view-transition-new\\(wave-$side\\)[^{]*\\{.*animation:none" <<<"$rules"; then
    fail public/css/site.css "Show the live $side wave from the start of the page transition (docs/design.md)."
  fi
done
if ! grep -Fq 'sessionStorage.getItem("waves.start")' public/js/waves.js ||
  ! grep -Fq 'sessionStorage.setItem("waves.start"' public/js/waves.js; then
  fail public/js/waves.js 'Keep one wave clock per tab instead of replaying a saved frame (docs/design.md).'
fi

# The links open first. Each half should stir only as its own words unfold.
if ! grep -Fq 'animationName !== "make-room"' public/js/waves.js ||
  ! grep -Fq 'leftSide ? ".upper .insert" : ".lower .insert"' public/js/waves.js ||
  ! grep -Fq 'target.matches(source)' public/js/waves.js; then
  fail public/js/waves.js 'Start the right pulse with the four links and the left with the name (docs/design.md).'
fi
grep -Fq 'animation: fill-page 300ms ease-out 750ms' public/css/home.css ||
  fail public/css/home.css 'Bring in the water as the links start opening (docs/design.md).'

# WebKit can return an empty animation list before the first frame.
if ! awk '
  /await new Promise\(requestAnimationFrame\)/ { frame = 1 }
  /curtain.*getAnimations/ && !frame { exit 1 }
' public/js/waves.js; then
  fail public/js/waves.js 'Wait for the first frame before checking the curtain for the opening pulse and koi (docs/design.md).'
fi

# Combine the two heights before picking a character.
if ! grep -Fq 'pulse.water.advance(' public/js/waves.js ||
  ! awk '
    /if \(swell &&/,/const space =/ {
      if (/radius/) exit 1
      if (/waveHeight \+=/) pulse = 1
    }
    /const ripple = .*waveHeight/ && pulse { ripple = 1 }
    /waveGlyphId\(cellInk, ripple\)/ && ripple { shared = 1 }
    END { if (!shared) exit 1 }
  ' public/js/waves.js; then
  fail public/js/waves.js 'Let the opening change the ASCII characters like a pointer ripple (docs/design.md).'
fi

if ! grep -Fq 'await unfolding;' public/js/waves.js || grep -Eq 'afterPulse|await .*(shockwave|pulse)' public/js/waves.js; then
  fail public/js/waves.js 'Start the koi when the curtain clears, not when the opening ripple settles (docs/design.md).'
fi

# Only the glyph strip and the offscreen name mask (one pixel per cell)
# draw text. Neither the artwork nor a second pass places extra characters.
if ! grep -Fq 'markGrid(marks, columns, rows, spacing, pitchY)' public/js/waves.js ||
  ! grep -Eq '^[[:space:]]+mark\(' public/js/koi.js ||
  ! awk '
    /^  class NameInk / { mask = 1 }
    /^  }$/ { mask = 0 }
    /\.fillText\(/ && !/\.fillText\(GLYPHS\[i\],/ {
      if (!mask || !/mask\.fillText\(el\.textContent,/) exit 1
    }
    /\.strokeText\(/ { exit 1 }
    /\.drawImage\(/ { sprites++ }
    /posArr\[.*\] *=/ { writes++ }
    /renderer\.draw\(/ { passes++ }
    END { if (sprites != 1 || writes != 3 || passes != 1) exit 1 }
  ' public/js/waves.js; then
  fail public/js/waves.js 'Replace characters on the shared ASCII grid. Keep one glyph per cell and one drawing pass (docs/design.md).'
fi

# Drift changes the ink of existing cells, never their screen coordinates.
if grep -Eq 'getContext|requestAnimationFrame|fillText|drawImage|posArr' public/js/willow.js ||
  ! grep -Fq 'this.wind?.step(c)' public/js/waves.js ||
  ! grep -Fq 'willow.sample(index, column, row' public/js/waves.js; then
  fail public/js/willow.js "Reflect the willow in Home's existing water grid and drawing pass (docs/design.md)."
fi

# The willow supplies ink, not a second, weaker ripple.
if grep -Eq 'waveGlyphId|this\.glyph' public/js/willow.js ||
  ! grep -Fq 'glyphId > waveGlyphId(cellInk, 0)' public/js/waves.js ||
  ! grep -Fq 'waveGlyphId(mix(waterInk, willow.ink, reflection))' public/js/waves.js ||
  ! grep -Fq 'mix(alpha, space * willow.coverage,' public/js/waves.js; then
  fail public/js/waves.js "Keep the crest's heavy characters and reflect the willow in their brightness (docs/design.md)."
fi

# 10. The travelling koi share the waves' grid and clock. A visit ends with the tab.
if grep -Eq 'Escape|\.quiet([^[:alnum:]_]|$)' public/js/waves.js public/js/koi.js; then
  fail public/js/waves.js 'Escape must not dismiss the koi or save a preference for the tab (docs/design.md).'
fi
if ! grep -Fq 'visit.emerged = true' public/js/koi.js || ! grep -Fq 'saved?.emerged' public/js/waves.js; then
  fail public/js/koi.js 'Both tails must leave the type before the fish can follow a link (docs/design.md).'
fi
if ! grep -Fq 'saved.inGutter' public/js/waves.js || ! grep -Fq 'hero && !visit.emerged' public/js/koi.js; then
  fail public/js/koi.js 'Resume fish already swimming in the gutter on the way Home. Only a new pair needs the lettering (docs/design.md).'
fi
if ! grep -Fq 'homeBounds.words' public/js/waves.js || grep -Fq 'getHomeBounds(pond' public/js/waves.js; then
  fail public/js/waves.js 'Fill the gaps between visible words on both halves, not just the side with the fish (docs/design.md).'
fi
if ! grep -Fq 'this.pigment.step(c, this.time)' public/js/waves.js ||
  ! awk '/^  class NameInk /,/^  }$/ { if (/next\[i [-+] (1|stride)\] \+= spread/) sides++ } END { exit sides != 4 }' public/js/waves.js ||
  ! grep -Fq 'mask.getImageData(' public/js/waves.js ||
  grep -Fq 'function nameInk(' public/js/waves.js; then
  fail public/js/waves.js 'Let ink from the strokes diffuse in all four directions, even in still water (docs/design.md).'
fi
if ! grep -Fq 'top: names[0]?.bottom' public/js/waves.js; then
  fail public/js/waves.js 'Keep the gap between ERIC and ZHENG free of wave characters (docs/design.md).'
fi
if ! grep -Fq 'homeBounds.names' public/js/waves.js ||
  ! grep -Fq '.hero.swimming .upper { color: transparent; }' public/css/home.css ||
  ! grep -Fq '.hero.swimming .lower [aria-hidden] { opacity: 0; }' public/css/home.css; then
  fail public/css/home.css 'Fade all the grey letters as ink spreads around both lines of the name (docs/design.md).'
fi
if grep -q 'localStorage' public/js/koi.js public/js/waves.js; then
  fail public/js/waves.js "Don't carry the fish into another visit. Use this tab's session storage (docs/design.md)."
fi
if ! grep -q 'koiFrame' public/js/waves.js || grep -Eq 'getContext|requestAnimationFrame' public/js/koi.js; then
  fail public/js/koi.js 'Let waves.js draw the koi in its own cells, not on a separate canvas or clock (docs/design.md).'
fi
if grep -Eq 'textContent|innerText|ERIC|ZHENG' public/js/koi.js; then
  fail public/js/koi.js "Keep Eric's name out of the fish. Use the waves for their scales (docs/design.md)."
fi
if ! grep -Fq 'addEventListener(leavePage, save)' public/js/waves.js ||
  ! grep -Fq 'addEventListener(leavePage, saveWake)' public/js/waves.js; then
  fail public/js/waves.js 'Save the fish and water on the same page swap. Back can restore a page before pagehide (docs/design.md).'
fi
# Only the entrance follows a path. Remember the swim, not a lap counter.
if grep -Eq 'loops\[|% length' public/js/koi.js ||
  ! grep -Fq 'visit.swimmers' public/js/koi.js ||
  ! grep -Fq 'const acceleration = thrust - m.speed * drag' public/js/koi.js ||
  ! grep -Fq 'm.speed += acceleration * dt' public/js/koi.js; then
  fail public/js/koi.js 'Let tail strokes propel both koi around the whole margin. Keep their momentum between pages (docs/design.md).'
fi
# Leaving the alphabet continues a swim already in progress.
if ! awk '
  /^function release\(/,/^}/ {
    if (/track\.speed/) speed = 1
    if (/track\.tempo/) tempo = 1
  }
  END { exit !(speed && tempo) }
' public/js/koi.js; then
  fail public/js/koi.js 'Carry the speed and rhythm out of the lettering, without a sudden slowdown (docs/design.md).'
fi
# Passing and turning can steer the fish or slow it, never shove it across the grid.
if ! awk '
  /^function steer\(/,/^}/ { if (/\.[xy] *[-+]?=/) exit 1 }
  /^function followHead\(/,/^}/ { if (/\.[xy] *[-+]=/ && !/head\.[xy] \+= d[xy] \* travel;/) exit 1 }
' public/js/koi.js; then
  fail public/js/koi.js 'Turn the koi before moving them forward. Never slide them sideways to make room (docs/design.md).'
fi
# Wider water changes the destinations, not just the origin of the drawing.
# Keep the nose, current samples and outgoing strokes on that same grid.
if ! grep -Fq 'const reach = xRoom *' public/js/koi.js ||
  ! grep -Fq 'current(left + x * scale,' public/js/koi.js ||
  ! grep -Fq 'mark(left + x * scale,' public/js/koi.js ||
  ! grep -Fq 'x: left + x * scale,' public/js/koi.js; then
  fail public/js/koi.js 'Use the open width for swimming, drawing, sensing and stirring the water (docs/design.md).'
fi
# Choose the crossing after the bank turn, when the nose is pointing back.
if ! grep -Fq 'm.cross = 352 - open' public/js/koi.js ||
  ! grep -Eq 'dy \* m\.direction > .*ahead >' public/js/koi.js ||
  ! grep -Fq 'ahead > 0 && (m.cross || other.cross)' public/js/koi.js; then
  fail public/js/koi.js 'Choose a crossing on the way out of a turn and give both fish room to turn (docs/design.md).'
fi
# Allow for the whole stroke in the drawing and at the water sample points.
if ! grep -Fq 'side * dy < 0 ? py : 900 - py' public/js/koi.js ||
  ! grep -Fq 'motion.forkRoom' public/js/koi.js ||
  ! grep -Fq 'sweepRoom(col, size, motion);' public/js/koi.js ||
  ! grep -Fq 'sweepRoom(col, size, m);' public/js/koi.js; then
  fail public/js/koi.js 'Ease the stroke before the fork reaches a bank. Check the fins against all four edges (docs/design.md).'
fi
if ! grep -Fq 'const clear = roomAhead(' public/js/koi.js ||
  ! awk '/^function roomAhead\(/,/^}/ { if (/j < other\.body\.length/) checked = 1 } END { exit !checked }' public/js/koi.js ||
  ! grep -Fq 'm.body[0].kick = m.effort' public/js/koi.js ||
  ! grep -Fq 'm.body[j - 1].kick' public/js/koi.js; then
  fail public/js/koi.js 'Keep the koi apart from nose to tail. Pass each stroke down the spine instead of swivelling the tail (docs/design.md).'
fi
# The two tips open under load, not on their own animation clock.
if ! grep -Eq 'const tuck = .*power.*speed' public/js/koi.js ||
  ! grep -Eq 'const offset = .*tuck.*fold' public/js/koi.js ||
  ! grep -Eq 'const lag = .*outside' public/js/koi.js; then
  fail public/js/koi.js 'Fold the inner lobe and let the outer tip trail as a turn reaches the fork (docs/design.md).'
fi
# A startle is a push and a glide, not a second tail-beat clock.
if ! awk '
  /^function feel\(/,/^}/ {
    if (/m\.pause = m\.recovery;/) exit 1
    if (/m\.side = 0;/) hesitate = 1
  }
  /^function paddle\(/,/^}/ {
    if (/(m\.stroke|const effort) = .*fleeing/) exit 1
    if (/const release = .*curl/) bend = 1
    if (/push = .*release/) push = 1
  }
  /^function followHead\(/,/^}/ { if (/m\.beat \+= travel/) carried = 1 }
  END { if (!(hesitate && bend && push && carried)) exit 1 }
' public/js/koi.js; then
  fail public/js/koi.js 'Let the tail straighten to launch a dart. Hesitate if blocked and never beat in place (docs/design.md).'
fi
# The shared water refracts the koi but never drags their scales apart.
if ! grep -Fq 'if (surface && !hasMark)' public/js/waves.js ||
  ! grep -Fq 'if (swell && !hasMark)' public/js/waves.js ||
  ! grep -Fq 'scaleLight(height, dx, dy' public/js/waves.js ||
  ! grep -Fq 'pond.sheen[index] * shimmer' public/js/waves.js ||
  ! grep -Fq 'bonus, e.sheen,' public/js/koi.js ||
  ! grep -Fq 'level(column - 1, row) - level(column + 1, row)' public/js/waves.js; then
  fail public/js/waves.js 'Light each scale from the slope of the ripple and carry its reflection with the fish (docs/design.md).'
fi
# Start in the dark strokes of the fork (by column 40), not just the dots.
if ! grep -Eq 'const transmission = Math\.min\(0\.[5-9].*web, .*\(col - (3[6-9]|40)\)' public/js/koi.js ||
  ! grep -Fq 'e.transmission * bloom' public/js/koi.js ||
  ! grep -Fq 'finGlyph(g, cellInk, height, through)' public/js/waves.js; then
  fail public/js/waves.js 'Fade the dark strokes of the fins into the water, with over half water at the tips (docs/design.md).'
fi
# The fins and a deeper glide follow the existing swim, not a second clock.
if ! grep -Fq 'side * (motion?.foldFin' public/js/koi.js ||
  ! grep -Fq 'clamp((-acceleration' public/js/koi.js ||
  ! grep -Fq 'm.dive = m.pause >' public/js/koi.js ||
  ! grep -Eq 'wake\(from, point, bow, 1 - .* \* depth\)' public/js/koi.js; then
  fail public/js/koi.js 'Fold the near fin on a pass, brake with both and soften only the diving koi wake (docs/design.md).'
fi
# The fish feel passing water, not their own strokes or raw mouse events.
if ! grep -Fq 'incoming.path.push(point)' public/js/waves.js ||
  ! grep -Fq 'const flow = current(' public/js/koi.js ||
  ! grep -Fq 'flow?.letters' public/js/koi.js ||
  ! grep -Fq 'onset: incoming.onset' public/js/waves.js ||
  ! grep -Fq 'front.onset === m.onset' public/js/koi.js ||
  grep -Eq 'addEventListener\("(pointermove|click)"' public/js/koi.js; then
  fail public/js/koi.js 'Let passing water bend each koi as a whole without its own wake startling it (docs/design.md).'
fi
# A weak push alone gets lost in the changing wave characters.
if ! awk '
  /const drag = point\.fishFrom .* \* coupling :/ { drag = $6 }
  /const pressure = point\.fishFrom .* \* coupling :/ { pressure = $6 }
  END { exit !(drag > pressure && pressure > 0) }
' public/js/waves.js; then
  fail public/js/waves.js 'Let the tails drag rows visibly sideways more than they push outwards (docs/design.md).'
fi
if grep -Ev '^[[:space:]]*//' public/js/koi.js | grep -E 'ripples|RIPPLE_SPEED|\.animate\(' >/dev/null ||
  grep -q 'class="accent"><span' pages/index.html; then
  fail public/js/koi.js 'Keep the name still. Swim through its strokes without bouncing individual letters or adding hover rings (docs/design.md).'
fi
if ! grep -Fq 'const hovered = !tank &&' public/js/koi.js || ! grep -q 'letterSpacing' public/js/koi.js; then
  fail public/js/koi.js 'Keep the full alphabet during the entrance and follow the spread of live links (docs/design.md).'
fi
if grep -Eq 'greeting|flecks|(scale|size|travel|visit\.time|beat|spread) [+=]+ .*(hovered|open|reach|flex)' public/js/koi.js; then
  fail public/js/koi.js 'Name hover only widens the existing strokes. No timed flick, particles, resizing or steering (docs/design.md).'
fi

if [[ -s $problems ]]; then
  printf "The docs don't match the repository:\n\n%s\n\n" "$(cat "$problems")" >&2
  exit 1
fi
echo "docs: $(wc -l <<<"$docs" | tr -d ' ') docs match the repository."
