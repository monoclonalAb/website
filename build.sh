#!/usr/bin/env bash
# Builds the site into out/, one folder per page (out/blog/page/2/index.html),
# plus the changelog feed, the sitemap and the images from content/.
#
#   content/  Markdown: blog posts, Leetcode entries, the changelog, the photos,
#             the books
#   pages/    each page's copy, in HTML
#   public/   copied into out/ as it is: CSS, JavaScript, fonts, photos, book
#             covers, icons
#
# Every file is checked as it's read. One that breaks a rule stops the build
# and says which file and why. Needs bash (3.2 is enough), pandoc 3 and the
# usual Unix tools. `make` runs it. `make serve` runs build.sh --update, which
# redoes only the pages that show the files changed since the last build (see
# the end).
set -euo pipefail
shopt -u patsub_replacement 2>/dev/null || true # bash 5.2: & in ${x//a/b} stays &
shopt -s nullglob
export LC_ALL=C # awk and sort work on bytes, the same on every machine
cd "$(dirname "$0")"

SITE_URL=https://www.ericzheng.nz
# The fewest entries on an index page. With JavaScript, public/js/page-fit.js
# shows as many more as fit on the screen.
PAGE_SIZE=5        # posts or changelog entries
BOOKS_PAGE_SIZE=10 # books on /books
SEP=$'\037' # separates the fields of a post's line in posts.tsv
# Where pages are written. A whole build writes a new site here and swaps it in
# for out/ at the end, so out/ never holds half a site; an update (at the end)
# writes into out/.
new=out.new.$$
out=$new
work=$(mktemp -d)
locked=''   # set while this build holds out.lock
writing=''  # set once an update has begun to change out/
finish() {
  local status=$?
  # Nothing interrupts the tidying up, and nothing may still be writing to
  # the folders it removes: whatever is running in the background (the
  # Markdown check, posts or indexes being built) is stopped first.
  trap '' INT TERM
  # shellcheck disable=SC2046 # a word for each process
  kill $(jobs -p) 2>/dev/null || true
  wait
  rm -rf "$work" "$new"
  # Stopped between the two renames at the end: put the last site back.
  if [[ ! -d out && -d out.old.$$ ]]; then mv "out.old.$$" out || true; fi
  # An update that failed partway may have left out/ half done. Forgetting
  # what out/ was built from makes the next build a whole one.
  if ((status != 0)) && [[ -n $writing ]]; then rm -f out.sources; fi
  if [[ -n $locked ]]; then rm -f out.lock; fi
}
trap finish EXIT

fail() {
  printf '%s\n' "$*" >&2
  exit 1
}
command -v pandoc >/dev/null || fail "build.sh needs pandoc: brew install pandoc"

# --- Helpers ---------------------------------------------------------------

# Text, made safe to put in HTML or an attribute.
esc() {
  local s=$1
  s=${s//&/&amp;}
  s=${s//</&lt;}
  s=${s//>/&gt;}
  s=${s//\"/&quot;}
  printf '%s' "$s"
}

# An attribute pandoc wrote, back to plain text.
unesc() {
  local s=$1
  s=${s//&quot;/'"'}
  s=${s//&#39;/"'"}
  s=${s//&lt;/'<'}
  s=${s//&gt;/'>'}
  s=${s//&amp;/'&'}
  printf '%s' "$s"
}

# Text as a JSON string, quotes included, safe inside a <script> too.
json() {
  local s=$1
  s=${s//\\/\\\\}
  s=${s//\"/\\\"}
  s=${s//$'\t'/\\t}
  s=${s//</\\u003c}
  printf '"%s"' "$s"
}

# Prints a here-document, like cat but without starting a process; the site
# has hundreds of pages, each printed from several. (For files, cat is faster.)
put() {
  local text
  IFS= read -r -d '' text || true
  printf '%s' "$text"
}

# Sets the variable named $1 to $2 without the spaces around it.
trim() {
  local s=$2
  s=${s#"${s%%[![:space:]]*}"}
  s=${s%"${s##*[![:space:]]}"}
  printf -v "$1" '%s' "$s"
}

months=(January February March April May June July August September October November December)
# 2025-01-09 → 9 January 2025
long_date() {
  printf '%d %s %s' "$((10#${1:8:2}))" "${months[$((10#${1:5:2} - 1))]}" "${1:0:4}"
}
# 2025-01-09 → 09/01/2025
short_date() { printf '%s/%s/%s' "${1:8:2}" "${1:5:2}" "${1:0:4}"; }
# 2025-01-09 → Thu, 09 Jan 2025 00:00:00 GMT, for the feed
rfc822() {
  local y=$((10#${1:0:4})) m=$((10#${1:5:2})) d=$((10#${1:8:2}))
  local offsets=(0 3 2 5 0 3 5 1 4 6 2 4) days=(Sun Mon Tue Wed Thu Fri Sat)
  local yy=$y
  ((m < 3)) && yy=$((y - 1))
  local weekday=$(((yy + yy / 4 - yy / 100 + yy / 400 + ${offsets[m - 1]} + d) % 7))
  printf '%s, %s %s %s 00:00:00 GMT' "${days[weekday]}" "${1:8:2}" "${months[m - 1]:0:3}" "$y"
}

# Index page N's path: /blog for page 1, /blog/page/N after that.
page_path() { if (($2 == 1)); then printf '/%s' "$1"; else printf '/%s/page/%s' "$1" "$2"; fi; }
# How many index pages N entries need, $2 (or PAGE_SIZE) to a page: at least
# one, even when there are none.
page_count() { local size=${2:-$PAGE_SIZE} n; n=$((($1 + size - 1) / size)); printf '%s' "$((n > 0 ? n : 1))"; }
# A whole list's entries from stdin, each starting on a line that begins $3,
# with all but page $1's ($2 a page) hidden, for public/js/page-fit.js.
hide_others() {
  awk -v first=$((($1 - 1) * $2 + 1)) -v last=$(($1 * $2)) -v start="$3" '
    index($0, start) == 1 { n++; if (n < first || n > last) sub(/>$/, " hidden>") }
    { print }'
}

# --- Markdown --------------------------------------------------------------

# GFM, like the Next.js site's remark-gfm: no YAML blocks or :emoji: codes,
# but GitHub's alerts (> [!NOTE]) for notes. Maths becomes MathML, which
# browsers draw themselves.
pandoc_md() { pandoc -f gfm-yaml_metadata_block-emoji -t html5 --math-method=mathml --wrap=preserve; }

# A Markdown file without its --- frontmatter ---.
body_of() { awk 'NR == 1 { next } done { print } /^---\r?$/ { done = 1 }' "$1"; }

# Markdown is data, not code: fails if any of the files has raw HTML or a #
# heading (the page title is the only h1). One pandoc pass reads them all.
check_markdown() {
  local file
  # Each file starts with a code block naming it, so a problem can be traced
  # back. pandoc's JSON is one line; split it at those blocks.
  for file in "$@"; do
    printf '\n\n~~~~ build-sh-file\n%s\n~~~~\n\n' "$file"
    if [[ $file == content/blog/* || $file == content/leetcode/* ]]; then body_of "$file"; else cat "$file"; fi
  done | pandoc -f gfm-yaml_metadata_block-emoji -t json | awk '
    {
      n = split($0, files, /\{"t":"CodeBlock","c":\[\["",\["build-sh-file"\],\[\]\],"/)
      for (i = 2; i <= n; i++) {
        file = substr(files[i], 1, index(files[i], "\"") - 1)
        if (files[i] ~ /"t":"Raw(Block|Inline)","c":\["html"/) problem = "raw HTML isn'\''t supported; use Markdown."
        else if (files[i] ~ /"t":"Header","c":\[1,/) problem = "start headings at ##; the title is the h1."
        if (problem) { print file ": " problem > "/dev/stderr"; exit 1 }
      }
    }'
}

# Turns Markdown on stdin into the site's HTML. $1: where relative image paths
# are served from. $2: a file to list the h2s and h3s in, one
# "level<TAB>id<TAB>text" a line.
# $3: anything, to end each heading with a link to it (a post's, not the lists').
markdown() {
  pandoc_md | awk -v base="$1" -v outline="$2" -v anchors="${3:-}" '
    BEGIN { used["top"] = 1; used["main"] = 1; used["on-this-page"] = 1 }
    function esc(s) {
      gsub(/&/, "\\&amp;", s); gsub(/</, "\\&lt;", s); gsub(/>/, "\\&gt;", s); gsub(/"/, "\\&quot;", s)
      return s
    }
    function plain(s) {
      gsub(/<[^>]*>/, "", s)
      gsub(/&lt;/, "<", s); gsub(/&gt;/, ">", s); gsub(/&quot;/, "\"", s); gsub(/&#39;/, "'\''", s)
      gsub(/&amp;/, "\\&", s)
      return s
    }
    # A heading id from its text: lower case, every run of other characters a
    # hyphen, and -2, -3 on repeats. Links to these ids are out in the world.
    function slug(text,   s, id, n) {
      s = tolower(text)
      gsub(/[^a-z0-9\200-\377]+/, "-", s)
      sub(/^-/, "", s); sub(/-$/, "", s)
      if (s == "") s = "section"
      id = s
      for (n = 2; (id in used); n++) id = s "-" n
      used[id] = 1
      return id
    }
    function heading(line,   pre, tag, n, rest, end, text, id) {
      if (!match(line, /<h[2-6]( id="[^"]*")?>/)) return line
      pre = substr(line, 1, RSTART - 1); tag = substr(line, RSTART, RLENGTH)
      rest = substr(line, RSTART + RLENGTH); n = substr(tag, 3, 1)
      end = index(rest, "</h" n ">")
      if (!end) return line
      text = plain(substr(rest, 1, end - 1))
      id = slug(text)
      if (n <= 3) print n "\t" id "\t" esc(text) > outline
      # On a post, a "#" at the end links to the heading, to copy or share.
      if (anchors) rest = substr(rest, 1, end - 1) " <a class=\"anchor\" href=\"#" id "\"><span class=\"sr-only\">link to " esc(text) "</span><span aria-hidden=\"true\">#</span></a>" substr(rest, end)
      return pre "<h" n " id=\"" id "\">" rest
    }
    # Relative image paths are served from base, and every image loads lazily.
    function images(line,   done, src) {
      done = ""
      while (match(line, /<img src="[^"]*"/)) {
        src = substr(line, RSTART + 10, RLENGTH - 11)
        if (src !~ /^([a-zA-Z]+:|\/)/) { sub(/^\.\//, "", src); src = base "/" src }
        done = done substr(line, 1, RSTART - 1) "<img src=\"" src "\" loading=\"lazy\""
        line = substr(line, RSTART + RLENGTH)
      }
      return done line
    }
    # pandoc labels the footnotes with a rule; the site uses a hidden heading,
    # which the article outline lists.
    /^<section id="footnotes"/ {
      print "<section class=\"footnotes\" role=\"doc-endnotes\">"
      print "<h2 class=\"sr-only\" id=\"" slug("Footnotes") "\">Footnotes</h2>"
      print "2\tfootnotes\tfootnotes" > outline
      next
    }
    {
      line = $0
      # Code: drop the empty link pandoc puts on every line, and let a
      # keyboard scroll the block.
      gsub(/<a href="#cb[0-9]+-[0-9]+" aria-hidden="true" tabindex="-1"><\/a>/, "", line)
      gsub(/<pre /, "<pre tabindex=\"0\" ", line); gsub(/<pre>/, "<pre tabindex=\"0\">", line)
      # Links to other sites open in a new tab.
      gsub(/<a href="https?:[^"]*"/, "& target=\"_blank\"", line)
      # Wide tables scroll sideways in a box a keyboard can reach.
      if (match(line, /<table[ >]/))
        line = substr(line, 1, RSTART - 1) "<div class=\"table-scroll\" tabindex=\"0\">" substr(line, RSTART)
      gsub(/<\/table>/, "</table></div>", line)
      print heading(images(line))
    }'
}

# --- Layout ----------------------------------------------------------------

og_image_alt="The home page: the split alphabet, with ERIC and ZHENG in red and about, blog, contents and changelog in white on the dark half"

# Loads checksums for public/css/* and public/js/* from $work/sources into
# ver_<path> variables so asset_url can append ?v=<crc>-<bytes> without
# spawning a subshell on every page.
load_asset_versions() {
  local crc bytes file key
  while read -r crc bytes file; do
    case $file in
    public/css/*.css | public/js/*.js)
      key=${file#public/}
      key=ver_${key//[^a-zA-Z0-9]/_}
      printf -v "$key" '%s-%s' "$crc" "$bytes"
      ;;
    esac
  done <"$work/sources"
}

# css/site.css → /css/site.css?v=<crc>-<bytes>, for immutable browser caching.
asset_url() {
  local key=ver_${1//[^a-zA-Z0-9]/_}
  printf '/%s?v=%s' "$1" "${!key}"
}

# Rewrites changed CSS/JS ?v= query strings across out/ HTML files during
# --update, so out/ stays identical to a whole build in a fraction of a second.
refresh_asset_urls() {
  local dir=$1 file pair old
  for file in "$dir"/*; do
    if [[ -d $file ]]; then
      refresh_asset_urls "$file"
    elif [[ $file == *.html ]]; then
      local dirty=''
      for pair in "${asset_swaps[@]}"; do
        old=${pair%%|*}
        if grep -qF "$old" "$file"; then dirty=1; break; fi
      done
      [[ -n $dirty ]] || continue
      awk -v pairs="$(printf '%s\n' "${asset_swaps[@]}")" '
        BEGIN {
          n = split(pairs, list, "\n")
          for (i = 1; i <= n; i++) {
            p = index(list[i], "|")
            if (p) { from[i] = substr(list[i], 1, p - 1); to[i] = substr(list[i], p + 1) }
          }
        }
        {
          for (i = 1; i <= n; i++) {
            if (!from[i]) continue
            out = ""
            rest = $0
            while ((at = index(rest, from[i])) > 0) {
              out = out substr(rest, 1, at - 1) to[i]
              rest = substr(rest, at + length(from[i]))
            }
            $0 = out rest
          }
          print
        }' "$file" >"$work/html.tmp"
      mv "$work/html.tmp" "$file"
    fi
  done
}

# The doctype and <head>.
#   $1 title        the whole <title>, like "About | Eric Zheng"
#   $2 path         the page's own path, like /about
#   $3 description
#   $4 css          stylesheets in public/css besides site.css, by name: "index"
#   $5 js           scripts in public/js besides waves.js, by name
#   $6 og_title     the link preview's title, if not $1
#   $7 published    an article's date, which makes the preview an article's
#   $8 image        the preview's picture as a full URL, if not the site's
#   $9 alt          that picture's text, unescaped
#   $10 head        more for the <head>, like structured data
page_start() {
  local title description url css js name og_title image alt=${9:-$og_image_alt} size=""
  title=$(esc "$1")
  description=$(esc "$3")
  url=$SITE_URL$2
  [[ $2 == / ]] && url=$SITE_URL
  og_title=$(esc "${6:-$1}")
  image=$(esc "${8:-$SITE_URL/opengraph-image.jpg}")
  alt=$(esc "$alt")
  # The site's own preview is 1200 by 630; a post's own picture can be any size.
  [[ -n ${8:-} ]] || size=$'<meta property="og:image:width" content="1200">\n<meta property="og:image:height" content="630">\n'
  # Chrome can decide whether to animate the page change before applying
  # site.css. Put just the opt-in before the first external stylesheet.
  css=""
  for name in site $4; do css+="<link rel=\"stylesheet\" href=\"$(asset_url "css/$name.css")\">"$'\n'; done
  js=""
  for name in waves $5; do
    # page-fit.js isn't deferred: it has to run before the page is drawn, or
    # a tall screen shows the page's few entries first, then jumps.
    if [[ $name == page-fit ]]; then
      js+="<script src=\"$(asset_url "js/$name.js")\"></script>"$'\n'
    elif [[ $name == waves ]]; then
      # waves.js paints the live canvas and must run before first paint and View Transition capture.
      js+="<script src=\"$(asset_url "js/$name.js")\" data-koi=\"$(asset_url js/koi.js)\" defer blocking=\"render\"></script>"$'\n'
    elif [[ $name == preview ]]; then
      # Home's preview.js registers its pagereveal listener before View Transition capture.
      js+="<script src=\"$(asset_url "js/$name.js")\" defer blocking=\"render\"></script>"$'\n'
    else
      js+="<script src=\"$(asset_url "js/$name.js")\" defer></script>"$'\n'
    fi
  done
  local display_font="" code_font=""
  if [[ $2 != / ]]; then
    display_font=$'<link rel="preload" href="/fonts/eiko/PPEiko-Medium.woff2" as="font" type="font/woff2" crossorigin>\n'
  fi
  if [[ " $4 " == *" article "* ]]; then
    code_font=$'<link rel="preload" href="/fonts/fira-code/FiraCode-Regular.woff2" as="font" type="font/woff2" crossorigin>\n'
  fi
  put <<EOF
<!doctype html>
<html lang="en-NZ">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>$title</title>
<meta name="description" content="$description">
<meta name="author" content="Eric Zheng">
<link rel="canonical" href="$url">
<link rel="alternate" type="application/rss+xml" href="$SITE_URL/changelog.xml" title="changelog by eric zheng">
<meta property="og:title" content="$og_title">
<meta property="og:description" content="$description">
<meta property="og:url" content="$url">
<meta property="og:site_name" content="Eric Zheng">
<meta property="og:locale" content="en_NZ">
<meta property="og:image" content="$image">
${size}<meta property="og:image:alt" content="$alt">
EOF
  if [[ -n ${7:-} ]]; then
    put <<EOF
<meta property="og:type" content="article">
<meta property="article:published_time" content="$7">
<meta property="article:author" content="Eric Zheng">
EOF
  else
    echo '<meta property="og:type" content="website">'
  fi
  put <<EOF
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="$title">
<meta name="twitter:description" content="$description">
<meta name="twitter:image" content="$image">
<meta name="twitter:image:alt" content="$alt">
<link rel="icon" href="/favicon.ico" sizes="32x32">
<link rel="icon" href="/icon.svg" type="image/svg+xml">
<link rel="apple-touch-icon" href="/apple-icon.png">
${display_font}<link rel="preload" href="/fonts/helvetica/Helvetica-Bold.woff2" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="/fonts/helvetica/Helvetica.woff2" as="font" type="font/woff2" crossorigin>
${code_font}<link rel="modulepreload" href="$(asset_url js/koi.js)">
<style>@media (prefers-reduced-motion: no-preference) { @view-transition { navigation: auto; } }</style>
$css$js${10:-}</head>
EOF
}

# The masthead, then <main>, on every page but Home.
#   $1 current   which masthead link is this page: about, blog, contents, changelog
#   $2 classes   extra classes for <main>
#   $3 heading   transition name shared with the link to this page
reading_start() {
  local name nav=""
  for name in about blog contents changelog; do
    [[ -n $nav ]] && nav+=$'\n      <span aria-hidden="true">~</span>\n'
    if [[ $name == "$1" ]]; then
      nav+="      <a href=\"/$name\" aria-current=\"page\">$name</a>"
    else
      nav+="      <a href=\"/$name\">$name</a>"
    fi
  done
  put <<EOF
<body>
<div id="top" class="page">
  <a class="skip" href="#main">Skip to content</a>
  <header class="masthead">
    <a href="/" class="logo" aria-label="Eric Zheng — home">ez<span>._</span></a>
    <nav aria-label="Site navigation" class="nav">
$nav
    </nav>
  </header>
  <main id="main" tabindex="-1" class="main${2:+ $2}" style="--heading: $3">
EOF
}

# The end of <main>, the footer and the edge waves.
reading_end() {
  put <<'EOF'
  </main>
  <footer class="footer">
    <div class="profiles">
      <a href="https://github.com/monoclonalAb" aria-label="GitHub" target="_blank"><svg width="20" height="20" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27s1.36.09 2 .27c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8"/></svg></a>
      <a href="https://www.linkedin.com/in/eric-zheng-nz/" aria-label="LinkedIn" target="_blank"><svg width="20" height="20" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M0 1.146C0 .513.526 0 1.175 0h13.65C15.474 0 16 .513 16 1.146v13.708c0 .633-.526 1.146-1.175 1.146H1.175C.526 16 0 15.487 0 14.854zm4.943 12.248V6.169H2.542v7.225zm-1.2-8.212c.837 0 1.358-.554 1.358-1.248-.015-.709-.52-1.248-1.342-1.248S2.4 3.226 2.4 3.934c0 .694.521 1.248 1.327 1.248zm4.908 8.212V9.359c0-.216.016-.432.08-.586.173-.431.568-.878 1.232-.878.869 0 1.216.662 1.216 1.634v3.865h2.401V9.25c0-2.22-1.184-3.252-2.764-3.252-1.274 0-1.845.7-2.165 1.193v.025h-.016l.016-.025V6.169h-2.4c.03.678 0 7.225 0 7.225z"/></svg></a>
      <a href="https://www.strava.com/athletes/130332761" aria-label="Strava" target="_blank"><svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M15.387 17.944l-2.089-4.116h-3.065L15.387 24l5.15-10.172h-3.066m-7.008-5.599l2.836 5.598h4.172L10.463 0l-7 13.828h4.169"/></svg></a>
    </div>
    <a href="#top">back to top</a>
  </footer>
  <div class="waves" data-side="right" aria-hidden="true"><canvas></canvas></div>
  <div class="waves" data-side="left" aria-hidden="true"><canvas></canvas></div>
</div>
</body>
</html>
EOF
}

# Sets page_title, page_description, page_css, page_js, page_nav, page_main
# and page_layout from the comment at the top of a file in pages/:
#   <!--
#   title: About
#   -->
page_fields() {
  local line key
  [[ $1 != "${page_fields_of:-}" ]] || return 0 # already read
  page_fields_of=$1
  page_title='' page_description='' page_css='' page_js='' page_nav='' page_main='' page_layout=''
  {
    IFS= read -r line
    [[ $line == '<!--'* ]] || return 0
    while IFS= read -r line && [[ $line != '-->'* ]]; do
      key=${line%%: *}
      case $key in
      title | description | css | js | nav | main | layout) printf -v "page_$key" '%s' "${line#"$key": }" ;;
      esac
    done
  } <"$1"
}
# A page's HTML, without that comment, and with the line "<!-- $2 -->" (if
# $2 is given) replaced by the file $3. The line "<!-- subscribe -->" becomes
# the sign-up for emails about new posts, folded away (subscribe_form).
page_body() {
  local line n=0 skip=''
  while IFS= read -r line || [[ -n $line ]]; do
    n=$((n + 1))
    if ((n == 1)) && [[ $line == '<!--'* ]]; then
      skip=1
    elif [[ -n $skip ]]; then
      if [[ $line == '-->'* ]]; then skip=''; fi
    elif [[ -n ${2:-} && $line =~ ^[[:blank:]]*"<!-- $2 -->"[[:blank:]]*$ ]]; then
      cat "$3"
    elif [[ $line =~ ^[[:blank:]]*"<!-- subscribe -->"[[:blank:]]*$ ]]; then
      subscribe_form fold
    else
      printf '%s\n' "$line"
    fi
  done <"$1"
}

# Each page's comment is as strict as a post's frontmatter, so a misspelt key
# or value fails the build rather than vanishing. A page needs a title and a
# description unless it has a layout.
check_pages() {
  awk '
    function fail(message) {
      printf "%s: %s\n", file, message > "/dev/stderr"; failed = 1; exit 1
    }
    function exists(path,   line, ok) { ok = (getline line < path) >= 0; close(path); return ok }
    function finish() {
      if (inside) fail("close the comment at the top with --> on a line of its own")
      if (!("layout" in value) && !("title" in value)) fail("title: add one")
      if (!("layout" in value) && !("description" in value)) fail("description: add one")
    }
    FNR == 1 {
      if (NR > 1) finish()
      file = FILENAME; split("", value); inside = 0
      if (/^<!--/) {
        if ($0 != "<!--") fail("put the <!-- that opens the comment at the top on a line of its own")
        inside = 1; next
      }
    }
    !inside { next }
    /-->/ { if ($0 != "-->") fail("put --> on a line of its own"); inside = 0; next }
    {
      if ($0 !~ /^[a-z]+: [^ \t]/) fail("can'\''t read \"" $0 "\"; write key: value")
      key = substr($0, 1, index($0, ":") - 1); v = substr($0, length(key) + 3)
      if (!index(" title description nav main css js layout ", " " key " ")) fail("unknown key " key "; use title, description, nav, main, css, js or layout")
      if (key in value) fail(key " appears twice")
      value[key] = v
      if (key == "layout" && v !~ /^(home|bare)$/) fail("layout: use home or bare")
      if (key == "nav" && v !~ /^(about|blog|contents|changelog)$/) fail("nav: use about, blog, contents or changelog")
      if (key == "css" || key == "js") {
        n = split(v, names, " ")
        for (i = 1; i <= n; i++) if (!exists("public/" key "/" names[i] "." key)) fail(key ": there is no public/" key "/" names[i] "." key)
      }
    }
    END { if (failed) exit 1; if (NR) finish() }
  ' pages/*.html
}

# --- Posts -------------------------------------------------------------------

# Every post becomes a line of posts.tsv, newest first, fields separated by
# $SEP: collection, slug, date, title, summary, problemId, problemUrl and
# difficulty. Blog posts are content/blog/<slug>/index.md, with their images
# beside them; Leetcode entries are content/leetcode/<slug>.md.
read_posts() {
  local dir file
  for dir in content/blog/*/; do
    [[ -f ${dir}index.md ]] || fail "${dir}: add an index.md, or delete the folder"
  done
  for file in content/blog/*/index.md content/leetcode/*.md; do
    [[ -s $file ]] || fail "$file: Missing --- frontmatter ---"
  done
  # Frontmatter is strict, so a misspelt key fails rather than vanishing. It is
  # a small part of YAML: key: value lines, a value plain, 'single' or
  # "double" quoted, and # comments.
  awk -v sep="$SEP" '
    function fail(message) {
      printf "%s: %s\n", file, message > "/dev/stderr"; failed = 1; exit 1
    }
    function begin() {
      file = FILENAME
      if ($0 !~ /^---\r?$/) fail("Missing --- frontmatter ---")
      inside = 1; split("", value); split("", quoted)
    }
    function read(line,   key, v, q, quote, rest, c) {
      sub(/\r$/, "", line)
      if (line ~ /^[ \t]*(#.*)?$/) return
      if (!match(line, /^[A-Za-z_][A-Za-z0-9_]*:([ \t]|$)/)) fail("can'\''t read \"" line "\"; write key: value")
      key = substr(line, 1, index(line, ":") - 1)
      v = substr(line, index(line, ":") + 1)
      gsub(/^[ \t]+|[ \t]+$/, "", v)
      q = 0
      if (v ~ /^["'\'']/) {
        # A quoted value ends at its closing quote; only a comment may follow.
        # In '\''single'\'' quotes, '\'''\'' is a quote; in "double", \ escapes.
        quote = substr(v, 1, 1); rest = substr(v, 2); v = ""; q = 1
        while (1) {
          if (rest == "") fail(key ": close the " quote " quote")
          c = substr(rest, 1, 1); rest = substr(rest, 2)
          if (quote == "'\''" && c == quote && substr(rest, 1, 1) == quote) { v = v c; rest = substr(rest, 2); continue }
          if (quote == "\"" && c == "\\") { v = v substr(rest, 1, 1); rest = substr(rest, 2); continue }
          if (c == quote) break
          v = v c
        }
        if (rest !~ /^([ \t]+#.*)?$/) fail(key ": only a # comment can follow the closing quote")
      } else {
        sub(/[ \t]+#.*$/, "", v)
        if (v ~ /^[][{}|>&*!%@`]/ || v ~ /: /) fail(key ": put the value in quotes")
      }
      if (key in value) fail(key " appears twice")
      value[key] = v; quoted[key] = q
    }
    function finish(   parts, collection, slug, allowed, key) {
      if (inside) fail("Missing --- frontmatter ---")
      split(file, parts, "/")
      collection = parts[2]; slug = parts[3]; sub(/\.md$/, "", slug)
      if (slug !~ /^[A-Za-z0-9_-]+$/) fail("name it with letters, digits, - and _ only")
      allowed = collection == "leetcode" ? " title date summary problemId problemUrl difficulty " : " title date summary "
      for (key in value) if (!index(allowed, " " key " ")) fail("unknown key " key "; use" allowed)
      if (value["title"] == "") fail("title: add one")
      if (value["date"] !~ /^[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]$/) fail("date: use YYYY-MM-DD")
      if (collection == "leetcode") {
        if (value["problemId"] !~ /^[0-9]+$/ || quoted["problemId"]) fail("problemId: use a number")
        if (value["problemUrl"] !~ /^https?:\/\/[^ ]+$/) fail("problemUrl: use a link")
        if (value["difficulty"] !~ /^(Easy|Medium|Hard)$/) fail("difficulty: use Easy, Medium or Hard")
        if (slug ~ /^(easy|medium|hard|page|[0-9][0-9][0-9][0-9])$/) fail("/leetcode/" slug " is one of the list'\''s pages; name it by its date")
      }
      print collection sep slug sep value["date"] sep value["title"] sep value["summary"] sep value["problemId"] sep value["problemUrl"] sep value["difficulty"]
    }
    FNR == 1 { if (NR > 1) finish(); begin(); next }
    inside && /^---\r?$/ { inside = 0; next }
    inside { read($0) }
    END { if (failed) exit 1; if (NR) finish() }
  ' content/blog/*/index.md content/leetcode/*.md >"$work/posts.unsorted"
  # Newest first; posts on the same day by slug.
  sort -t "$SEP" -k3,3r -k2,2 "$work/posts.unsorted" >"$work/posts.tsv"
}

# Each post's neighbours in its collection, from a posts.tsv: collection, slug,
# then the slug, title and date of the post before it (older) and after it (newer),
# empty at either end. A post's page links to both.
neighbours() {
  awk -F "$SEP" -v OFS="$SEP" '
    { c = $1; n[c]++; i = n[c]; slug[c, i] = $2; title[c, i] = ($8 != "" ? $6 ". " : "") $4; date[c, i] = $3; order[++all] = c SUBSEP i }
    END {
      for (k = 1; k <= all; k++) {
        split(order[k], at, SUBSEP); c = at[1]; i = at[2] + 0
        print c, slug[c, i], slug[c, i + 1], title[c, i + 1], date[c, i + 1], slug[c, i - 1], title[c, i - 1], date[c, i - 1]
      }
    }' "$1"
}

# "on this page:", from a post's outline (see markdown): each h2, with its h3s
# in a list under it; an h3 before the first h2 stands alone. Prints nothing
# unless there are two h2s or more, the footnotes counting as one.
outline_nav() {
  awk -F '\t' '
    # Closes the last h2 item, on its own line if it has h3s.
    function finish() { return nested ? "      </ol>\n    </li>" : "</li>" }
    { level[NR] = $1; id[NR] = $2; text[NR] = $3; if ($1 == 2) h2s++ }
    END {
      if (h2s < 2) exit
      print "<nav class=\"outline\" aria-labelledby=\"on-this-page\">"
      print "  <h2 id=\"on-this-page\">on this page<span>:</span></h2>"
      print "  <ol>"
      for (i = 1; i <= NR; i++) {
        link = "<a href=\"#" id[i] "\">" text[i] "</a>"
        if (level[i] == 3 && item) {
          if (!nested) print "\n      <ol>"
          print "        <li>" link "</li>"
          nested = 1
          continue
        }
        if (item) print finish()
        printf "    <li>%s", link
        item = 1; nested = 0
      }
      print finish()
      print "  </ol>"
      print "</nav>"
    }' "$1"
}

# A post's page: /blog/<slug> or /leetcode/<slug>.
article() {
  local collection=$1 slug=$2 date=$3 title=$4 summary=$5 problem_id=$6 problem_url=$7 difficulty=$8
  local older_slug=$9 older_title=${10} older_date=${11} newer_slug=${12} newer_title=${13} newer_date=${14}
  local file base outline body description back meta="" link="" toc css=article js=""
  local url image="" alt="" picture="" data
  local older="" newer=""
  if [[ $collection == blog ]]; then
    file=content/blog/$slug/index.md base=/writing-assets/blog/$slug css="article subscribe comments" js=comments
  else
    file=content/$collection/$slug.md base=/writing-assets/$collection
  fi
  outline=$work/outline.$collection.$slug body=$work/body.$collection.$slug
  : >"$outline"
  body_of "$file" | markdown "$base" "$outline" anchors >"$body"
  toc=$(outline_nav "$outline")
  if [[ -n $difficulty ]]; then
    meta=" · $difficulty"
    link="  <p><a href=\"$(esc "$problem_url")\" target=\"_blank\">LeetCode problem $problem_id</a></p>"
  fi
  description=${summary:-"$title — writing by eric zheng"}
  # A post with a picture shows its first one when it's shared, and says so
  # to search engines too.
  image=$(grep -o -m 1 '<img src="[^"]*"[^>]*>' "$body" | head -n 1) || true
  if [[ -n $image ]]; then
    [[ $image != *' alt="'* ]] || { alt=${image#*' alt="'} alt=$(unesc "${alt%%\"*}"); }
    image=${image#'<img src="'} image=$(unesc "${image%%\"*}")
    case $image in
      //*) picture=https:$image ;;
      /*) picture=$SITE_URL$image ;;
      *) picture=$image ;;
    esac
  fi
  url=$SITE_URL/$collection/$slug
  data=$'<script type="application/ld+json">\n'
  data+="{\"@context\":\"https://schema.org\",\"@type\":\"BlogPosting\",\"headline\":$(json "$title"),\"description\":$(json "$description"),\"datePublished\":\"$date\",\"url\":\"$url\",\"mainEntityOfPage\":\"$url\",\"inLanguage\":\"en-NZ\",\"image\":$(json "${picture:-$SITE_URL/opengraph-image.jpg}"),\"author\":{\"@type\":\"Person\",\"name\":\"Eric Zheng\",\"url\":\"$SITE_URL\"},\"isPartOf\":{\"@type\":\"Blog\",\"name\":\"$collection\",\"url\":\"$SITE_URL/$collection\"}}"
  data+=$'\n</script>\n'
  if [[ -n $older_slug ]]; then
    older="<a href=\"/$collection/$older_slug\" rel=\"prev\"><span class=\"meta\">previous</span><span class=\"title\">$(esc "$older_title")</span><time datetime=\"$older_date\">$(long_date "$older_date")</time></a>"
  fi
  if [[ -n $newer_slug ]]; then
    newer="<a href=\"/$collection/$newer_slug\" rel=\"next\"><span class=\"meta\">next</span><span class=\"title\">$(esc "$newer_title")</span><time datetime=\"$newer_date\">$(long_date "$newer_date")</time></a>"
  fi
  back="<p class=\"meta\"><a href=\"/$collection\">back to $collection</a></p>"
  if [[ $collection == blog ]]; then
    back="<div class=\"meta-row\">
$back
<p class=\"meta\">subscribe by <a href=\"#subscribe\">email</a></p>
</div>"
  fi
  {
    page_start "$title | Eric Zheng" "/$collection/$slug" "$description" "$css" "$js" "$title" "$date" "$picture" "$alt" "$data"
    reading_start "$collection" "" "post-$collection-$slug"
    put <<EOF
$back
<header class="article-header" style="--date: date-$collection-$slug">
  <h1>$(esc "$title")</h1>
  <p class="meta"><time datetime="$date">$(long_date "$date")</time>$meta</p>
$link
</header>
$toc
<article class="prose">
EOF
    cat "$body"
    echo "</article>"
    if [[ -n $older_slug$newer_slug ]]; then
      put <<EOF
<nav class="post-nav" aria-label="More posts">
  $older
  $newer
</nav>
EOF
    fi
    if [[ $collection == blog ]]; then
      subscribe_form section
      comments_section "$slug"
    fi
    reading_end
  } >"$out/$collection/$slug/index.html"
}

# The comments under a blog post. api/comments.mjs keeps them: the form sends a
# new one there, and public/js/comments.js fetches the approved ones, fills
# the list and shows the line for its state (data-state). Without JavaScript
# the <noscript> line shows instead, and the form still sends. After a send,
# api/comments.mjs comes back to #comment-sent, which CSS shows by :target in
# the form's place; with JavaScript, the reader's own comment also shows at
# the end of the list, greyed, with data-waiting where the date goes.
comments_section() {
  local slug=$1
  put <<EOF
<section class="comments" id="comments" data-post="$slug" data-waiting="waiting for me to read it" aria-labelledby="comments-heading">
  <div class="comments-head">
    <h2 id="comments-heading">comments<span>:</span></h2>
    <p class="comments-count" hidden><span></span> so far</p>
  </div>
  <p class="comments-status" data-state="loading" hidden>loading comments…</p>
  <p class="comments-status" data-state="none" hidden>no comments yet. be the first to leave one.</p>
  <p class="comments-status" data-state="failed" hidden>comments couldn’t load right now. <a href="/blog/$slug">try again</a></p>
  <noscript><p class="comments-status">comments need javascript to show. you can still leave one below.</p></noscript>
  <ol class="comment-list" hidden></ol>
  <div class="comment-sent" id="comment-sent">
    <h3>sent<span>:</span></h3>
    <p>thanks! your comment is with me now. it’ll show up here once i’ve read it.</p>
    <p><a href="#comment-form">leave another</a></p>
  </div>
  <form class="comment-form" id="comment-form" method="post" action="/api/comments">
    <div class="comment-form-head">
      <h3>leave one<span>:</span></h3>
      <p>it shows up here once i’ve read it.</p>
    </div>
    <input type="hidden" name="post" value="$slug">
    <div class="comment-fields">
      <div class="comment-field">
        <label for="comment-name">name</label>
        <input id="comment-name" name="name" required maxlength="80" autocomplete="name">
      </div>
      <div class="comment-field">
        <div class="comment-label"><label for="comment-email">email</label> <span id="comment-email-note">never shown</span></div>
        <input id="comment-email" name="email" type="email" required maxlength="254" autocomplete="email" aria-describedby="comment-email-note">
      </div>
    </div>
    <div class="comment-field">
      <label for="comment-text">comment</label>
      <textarea id="comment-text" name="text" rows="5" required maxlength="4000"></textarea>
    </div>
    <div class="comment-trap" aria-hidden="true"><label>website <input name="website" tabindex="-1" autocomplete="off"></label></div>
    <button type="submit">send</button>
  </form>
</section>
EOF
}

# The sign-up for emails about new blog posts: an address, sent to
# api/subscribe.mjs. $1 is where. "fold" is under the heading on /blog, at
# <!-- subscribe --> in pages/blog.html: hidden until "subscribe by email"
# beside the heading opens it (CSS, :target). "section" ends a blog post,
# before the comments, and the same line at the top of the post links to it.
# Paper page "Audit · New-post emails · sign-up and email", D and D2.
subscribe_form() {
  local note='one email each time i post. unsubscribe from any of them in one click.' form
  IFS= read -r -d '' form <<'EOF' || true
  <form class="subscribe-form" method="post" action="/api/subscribe">
    <input id="subscribe-email" name="email" type="email" required maxlength="254" autocomplete="email" placeholder="you@example.com" aria-label="email" aria-describedby="subscribe-note">
    <div class="subscribe-trap" aria-hidden="true"><label>website <input name="website" tabindex="-1" autocomplete="off"></label></div>
    <button type="submit">subscribe</button>
  </form>
EOF
  form=${form%$'\n'}
  if [[ $1 == fold ]]; then
    put <<EOF
<div class="subscribe subscribe-fold" id="subscribe">
$form
  <p class="subscribe-note" id="subscribe-note">$note</p>
</div>
EOF
  else
    put <<EOF
<section class="subscribe subscribe-section" id="subscribe" aria-labelledby="subscribe-heading">
  <h2 id="subscribe-heading">new posts by email<span>:</span></h2>
  <p class="subscribe-note" id="subscribe-note">$note</p>
$form
</section>
EOF
  fi
}

# Renders the page of every post in $1 (lines of posts.tsv), a few at a time.
articles() {
  local jobs chunk pid pids=() dirs=() collection slug rest
  while IFS=$SEP read -r collection slug rest; do dirs+=("$out/$collection/$slug"); done <"$1"
  ((${#dirs[@]})) || return 0
  mkdir -p "${dirs[@]}"
  jobs=$(getconf _NPROCESSORS_ONLN 2>/dev/null || echo 4)
  # Each line gets its post's neighbours, for the links at the end of its page.
  awk -F "$SEP" -v jobs="$jobs" -v dir="$work" '
    NR == FNR { near[$1 FS $2] = $3 FS $4 FS $5 FS $6 FS $7 FS $8; next }
    { print $0 FS near[$1 FS $2] > (dir "/chunk." (FNR % jobs)) }' <(neighbours "$work/posts.tsv") "$1"
  for chunk in "$work"/chunk.*; do
    (
      while IFS=$SEP read -r collection slug date title summary problem_id problem_url difficulty older_slug older_title older_date newer_slug newer_title newer_date; do
        article "$collection" "$slug" "$date" "$title" "$summary" "$problem_id" "$problem_url" "$difficulty" "$older_slug" "$older_title" "$older_date" "$newer_slug" "$newer_title" "$newer_date"
      done <"$chunk"
    ) &
    pids+=($!)
  done
  for pid in ${pids[@]+"${pids[@]}"}; do wait "$pid" || fail "build.sh: a post failed to build (above)"; done
}

# The row after an index's last entry: previous, the page number, next. The
# page number is a field you can type a page into (public/js/page-jump.js).
# Prints nothing when everything fits on one page. public/js/page-fit.js
# rewrites the row when it fits more entries to the screen, in the same markup.
pagination() {
  local collection=$1 page=$2 pages=$3 size=${4:-$PAGE_SIZE} previous next
  ((pages > 1)) || return 0
  if ((page > 1)); then
    previous="<a href=\"$(page_path "$collection" $((page - 1)))\" rel=\"prev\">previous</a>"
  else
    previous='<span class="inactive" aria-hidden="true">previous</span>'
  fi
  if ((page < pages)); then
    next="<a href=\"$(page_path "$collection" $((page + 1)))\" rel=\"next\">next</a>"
  else
    next='<span class="inactive" aria-hidden="true">next</span>'
  fi
  # The current page is grey hint text, not the value: without JavaScript the
  # field can't select its own text, so a filled-in 8 would become 812 when
  # you type 12.
  put <<EOF
<nav class="pagination" aria-label="Pagination" data-page-size="$size">
  <span class="end">$previous</span>
  <form class="jump" action="/$collection/page">
    <label><span class="sr-only">Page $page of $pages</span><input type="number" name="page" min="1" max="$pages" required placeholder="$page" autocomplete="off" enterkeyhint="go" style="--digits: ${#pages}"></label><span aria-hidden="true">/ $pages</span>
  </form>
  <span class="end last">$next</span>
</nav>
EOF
}

# An index page: its copy from pages/<collection>.html, with the list (and
# pagination) at <!-- list -->. The rest of the arguments add scripts. The
# list is the whole collection, with every entry not on this page hidden, so
# public/js/page-fit.js can show as many as fit on the screen.
index_page() {
  local collection=$1 page=$2 pages=$3 list=$4 js=${5:-}
  local source=pages/${collection%%/*}.html path title dir year month level
  path=$(page_path "$collection" "$page")
  page_fields "$source"
  title=$page_title
  # A Leetcode view: "Leetcode, July 2025, hard" for leetcode/2025/07/hard.
  if [[ $collection =~ ^[a-z]+/?([0-9]{4})?/?([0-9]{2})?/?([a-z]*)$ ]]; then
    year=${BASH_REMATCH[1]:-} month=${BASH_REMATCH[2]:-} level=${BASH_REMATCH[3]:-}
    [[ -z $year ]] || title="$title, ${month:+${months[$((10#$month - 1))]} }$year"
    [[ -z $level ]] || title="$title, $level"
  fi
  ((page > 1)) && title="$title, page $page"
  ((pages > 1)) && js="$js page-fit page-jump"
  dir=$out${path}
  [[ -d $dir ]] || mkdir -p "$dir"
  {
    page_start "$title | Eric Zheng" "$path" "$page_description" "$page_css" "$page_js$js"
    reading_start "$page_nav" "$page_main" "${collection%%/*}"
    page_body "$source" list "$list"
    reading_end
  } >"$dir/index.html"
}

# Deletes a collection's index pages after page $2, which an update leaves
# behind when its list gets shorter.
drop_pages_after() {
  local dir
  for dir in "$out/$1/page"/*; do
    if ((${dir##*/} > $2)); then rm -rf "$dir"; fi
  done
  rmdir "$out/$1/page" 2>/dev/null || true # if no pages are left in it
}

# The indexes of the collections named, PAGE_SIZE posts a page: /blog, and
# /leetcode with its views. A view is every solution (/leetcode), a year's
# (/leetcode/2025) or a month's (/leetcode/2025/07), and each of those by
# difficulty (/leetcode/2025/07/hard). Only views with solutions are built.
# Above each view's list are the dailies: the streak, and a square for each
# day of the year shown. /leetcode shows the newest year, so that year has no
# page of its own.
post_indexes() {
  local collection views view count pages page list jobs job n pid pids
  for collection in "$@"; do
    # The views come and go (a month's first solution, a year's last), so an
    # update starts them afresh.
    [[ $collection != leetcode ]] || rm -rf "$out"/leetcode/{page,easy,medium,hard,[0-9][0-9][0-9][0-9]}
    # Every page's list in one go, each with the entries not on that page
    # hidden. Prints each view's path and how many entries it has.
    views=$(awk -F "$SEP" -v c="$collection" -v size="$PAGE_SIZE" -v dir="$work" '
      function esc(s) { gsub(/&/, "\\&amp;", s); gsub(/</, "\\&lt;", s); gsub(/>/, "\\&gt;", s); gsub(/"/, "\\&quot;", s); return s }
      function long_date(d) { return (substr(d, 9, 2) + 0) " " names[substr(d, 6, 2) + 0] " " substr(d, 1, 4) }
      # The days from 1 January 1970, a Thursday, to a date.
      function day_number(y, m, d) {
        if (m <= 2) { y--; m += 12 }
        return 365 * y + int(y / 4) - int(y / 100) + int(y / 400) + int((153 * (m - 3) + 2) / 5) + d - 719469
      }
      function day_of(s) { return day_number(substr(s, 1, 4), substr(s, 6, 2) + 0, substr(s, 9, 2) + 0) }
      # A link to the view of span s ("" for every solution, a year or a
      # year/month) and difficulty d, or only its words when that view would
      # be empty.
      function link(s, d, attributes, words) {
        return "<a" (count[s "|" d] ? " href=\"/" c (s == "" ? "" : "/" s) (d == "" ? "" : "/" d) "\"" : "") attributes ">" words "</a>"
      }
      # Leetcode: a link to each difficulty above the list, the one shown marked.
      function difficulties(s, d,   out, i) {
        out = "<nav class=\"difficulties\" aria-label=\"Difficulty\">\n"
        out = out "  " link(s, "", d == "" ? " aria-current=\"page\"" : "", "all <span>" (count[s "|"] + 0) "</span>") "\n"
        for (i = 1; i <= 3; i++)
          out = out "  " link(s, tolower(levels[i]), " data-difficulty=\"" levels[i] "\"" (d == tolower(levels[i]) ? " aria-current=\"page\"" : ""), tolower(levels[i]) " <span>" (count[s "|" tolower(levels[i])] + 0) "</span>") "\n"
        return out "</nav>"
      }
      # Leetcode: the streak, a link to each year, and the year shown as two
      # halves, a column a week from Monday down, the second from the week 1
      # July is in. A day with a solution links
      # to it, in its colour unless another difficulty is picked; the days of
      # a picked month are marked. The squares are for a mouse: the keyboard
      # and screen readers skip them, as the months and the list lead to the
      # same solutions. Under each half are its months, each a link to its
      # view, from the week of its first day as far as the next month.
      function dailies(s, d,   y, picked, out, i, jan1, off, weeks, first, m, n, day, key, place, half, cells, at, until, labels, words) {
        y = s == "" ? newest : substr(s, 1, 4); picked = substr(s, 6, 2) + 0
        out = "<section class=\"dailies\" aria-labelledby=\"streak\">\n  <header>\n"
        out = out "    <h2 id=\"streak\">streak<span>:</span> " streak (streak == 1 ? " day" : " days") "</h2>\n"
        out = out "    <p class=\"run\">" run "</p>\n    <nav class=\"years\" aria-label=\"Year\">\n"
        for (i = nyears; i >= 1; i--) out = out "      " link(years[i] == newest ? "" : years[i], d, years[i] == y ? " aria-current=\"true\"" : "", years[i]) "\n"
        out = out "    </nav>\n  </header>\n"
        jan1 = day_number(y, 1, 1); off = (jan1 + 3) % 7
        weeks = int((off + day_number(y + 1, 1, 1) - jan1 + 6) / 7); first = int((off + day_number(y, 7, 1) - jan1) / 7)
        for (m = 1; m <= 12; m++) {
          at[m] = int((off + n) / 7) - (m < 7 ? 0 : first) + 1
          for (day = 1; day <= day_number(y, m + 1, 1) - day_number(y, m, 1); day++) {
            key = sprintf("%s-%02d-%02d", y, m, day)
            place = n == 0 && off ? " style=\"grid-row:" (off + 1) "\"" : ""
            half = int((off + n++) / 7) < first ? 1 : 2
            if (key in on) {
              i = on[key]
              cells[half] = cells[half] "        <a href=\"/" c "/" slug[i] "\" tabindex=\"-1\"" (d == "" || tolower(level[i]) == d ? " data-difficulty=\"" level[i] "\"" : "") (m == picked ? " class=\"in\"" : "") place "><span><small>" long_date(key) " &middot; " level[i] "</small> " title[i] "</span></a>\n"
            } else cells[half] = cells[half] "        <i" (key > date[1] ? " class=\"later\"" : "") place "></i>\n"
          }
        }
        for (m = 12; m >= 1; m--) {
          half = m < 7 ? 1 : 2
          place = " style=\"grid-column:" at[m] "/" (until[half] ? until[half] : -1) "\""
          until[half] = at[m]
          words = "<span>" tolower(substr(names[m], 1, 3))
          # A picked month leads back to its year.
          if (m == picked) words = link(y == newest ? "" : y, d, " aria-current=\"true\"" place, words "<span aria-hidden=\"true\"> &times;</span><span class=\"sr-only\"> (show all of " y ")</span></span>")
          else words = link(y "/" sprintf("%02d", m), d, place, words "</span>")
          labels[half] = "      " words "\n" labels[half]
        }
        out = out "  <div class=\"year\" style=\"--widest:" (first > weeks - first ? first : weeks - first) "\">\n"
        for (half = 1; half <= 2; half++)
          out = out "    <div class=\"half\" style=\"--weeks:" (half == 1 ? first : weeks - first) "\">\n      <div class=\"days\" aria-hidden=\"true\">\n" cells[half] "      </div>\n" labels[half] "    </div>\n"
        return out "  </div>\n</section>"
      }
      # Writes the list for every page of a view, and prints its path and size.
      function view(s, d,   from, name, head, shown, n, i, k, pages, page, file) {
        from = s; sub(/\//, "-", from)
        for (i = 1; i <= total; i++) if ((s == "" || index(date[i], from) == 1) && (d == "" || tolower(level[i]) == d)) shown[++n] = i
        name = c (s == "" ? "" : "/" s) (d == "" ? "" : "/" d)
        if (nyears) head = dailies(s, d) "\n" difficulties(s, d) "\n"
        pages = n ? int((n + size - 1) / size) : 1
        for (page = 1; page <= pages; page++) {
          file = name; gsub(/\//, ".", file); file = dir "/list." file "." page
          printf "%s", head > file
          print "<ul class=\"entries\">" > file
          for (k = 1; k <= n; k++) { i = shown[k]; print start[i] (k > (page - 1) * size && k <= page * size ? "" : " hidden") ">\n" rest[i] > file }
          print "</ul>" > file
          close(file)
        }
        print name, n + 0
      }
      # A span on its own, then by each difficulty it has.
      function views(s,   i) {
        view(s, "")
        for (i = 1; i <= 3; i++) if (count[s "|" tolower(levels[i])]) view(s, tolower(levels[i]))
      }
      BEGIN {
        split("January February March April May June July August September October November December", names, " ")
        split("Easy Medium Hard", levels, " ")
      }
      $1 != c { next }
      {
        i = ++total; slug[i] = $2; date[i] = $3; level[i] = $8
        if ($8 != "") {
          start[i] = "  <li data-difficulty=\"" $8 "\""
          title[i] = $6 ". " esc($4); summary = $8
          # Leetcode: the square of a day opens the first of its solutions.
          if (!($3 in on)) on[$3] = i
          year = substr($3, 1, 4); month = year "/" substr($3, 6, 2); lower = tolower($8)
          if (!(year in seen)) { seen[year] = 1; years[++nyears] = year }
          if (!(month in seen)) { seen[month] = 1; months[++nmonths] = month }
          count["|"]++; count["|" lower]++; count[year "|"]++; count[year "|" lower]++; count[month "|"]++; count[month "|" lower]++
        } else {
          start[i] = "  <li"
          title[i] = esc($4); summary = esc($5)
        }
        start[i] = start[i] " style=\"--heading: post-" c "-" $2 "; --date: date-" c "-" $2 "\""
        rest[i] = "    <time datetime=\"" $3 "\">" long_date($3) "</time>\n    <div>\n      <h2><a href=\"/" c "/" $2 "\"><span>" title[i] "</span></a></h2>\n"
        if (summary != "") rest[i] = rest[i] "      <p class=\"summary\">" summary "</p>\n"
        rest[i] = rest[i] "    </div>\n  </li>"
      }
      END {
        if (!nyears) { view("", ""); exit }
        # The streak: the days in a row up to the newest solution, and when
        # they ran from, without the year if it is the same.
        newest = years[1]; streak = 1; from = date[1]
        for (i = 2; i <= total && day_of(date[i]) >= day_of(from) - 1; i++) if (date[i] != from) { streak++; from = date[i] }
        run = long_date(date[1])
        if (streak > 1) run = (substr(from, 1, 4) == newest ? substr(long_date(from), 1, length(long_date(from)) - 5) : long_date(from)) " &ndash; " run
        views("")
        for (i = 2; i <= nyears; i++) views(years[i])
        for (i = 1; i <= nmonths; i++) views(months[i])
      }' "$work/posts.tsv")
    # The pages, a few views at a time.
    jobs=$(getconf _NPROCESSORS_ONLN 2>/dev/null || echo 4)
    pids=()
    for ((job = 0; job < jobs; job++)); do
      (
        n=0
        while read -r view count; do
          ((n++ % jobs == job)) || continue
          pages=$(page_count "$count")
          for ((page = 1; page <= pages; page++)); do
            list="$work/list.${view//\//.}.$page"
            pagination "$view" "$page" "$pages" >>"$list"
            index_page "$view" "$page" "$pages" "$list"
          done
          drop_pages_after "$view" "$pages"
        done <<<"$views"
      ) &
      pids+=($!)
    done
    for pid in "${pids[@]}"; do wait "$pid" || fail "build.sh: an index failed to build (above)"; done
  done
}

# --- Changelog -------------------------------------------------------------

# content/changelog.md, newest first: each entry is a "## 2025-01-09" heading
# over a little Markdown, one a day. Writes changelog.tsv (date and the text
# for the feed, links reduced to their words) and one HTML file per entry.
read_changelog() {
  local file=content/changelog.md
  awk -v sep="$SEP" '
    function fail(message) { print "content/changelog.md: " message > "/dev/stderr"; failed = 1; exit 1 }
    function finish(   text) {
      if (date == "") return
      text = body
      while (match(text, /\[[^]]*\]\([^)]*\)/)) {
        link = substr(text, RSTART, RLENGTH); sub(/\]\(.*$/, "", link)
        text = substr(text, 1, RSTART - 1) substr(link, 2) substr(text, RSTART + RLENGTH)
      }
      gsub(/[ \t\r\n]+/, " ", text); gsub(/^ | $/, "", text)
      if (text == "") fail(date " has no text")
      print date sep text
    }
    /^## / {
      finish()
      title = substr($0, 4); gsub(/^[ \t]+|[ \t\r]+$/, "", title)
      if (title !~ /^[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]$/) fail("\"## " title "\" should look like \"## 2025-01-09\"")
      if (title == date) fail(title " appears twice; join its entries into one")
      if (date != "" && title > date) fail(title " is newer than " date "; put it above")
      date = title; body = ""; next
    }
    date == "" { if ($0 !~ /^[ \t\r]*$/) fail("start with an entry, like \"## 2025-01-09\""); next }
    { body = body "\n" $0 }
    END { if (!failed) finish(); if (failed) exit 1 }' "$file" >"$work/changelog.tsv"
  # One pandoc pass for the lot; each entry is what follows its <h2>.
  markdown /writing-assets /dev/null <"$file" | awk -v dir="$work" '
    /^<h2[ >]/ { n++; next }
    n { print > (dir "/entry." n) }'
}

# /changelog, PAGE_SIZE entries a page, and /changelog.xml.
changelog() {
  local count pages page list n date text
  count=$(wc -l <"$work/changelog.tsv")
  pages=$(page_count "$count")
  # Every entry, once; each page hides the ones that aren't on it.
  n=0
  while IFS=$SEP read -r date text; do
    n=$((n + 1))
    echo "  <li id=\"changelog-$date\">"
    echo "    <time datetime=\"$date\">$(short_date "$date")</time>"
    echo "    <div>"
    cat "$work/entry.$n"
    echo "    </div>"
    echo "  </li>"
  done <"$work/changelog.tsv" >"$work/changelog.entries"
  for ((page = 1; page <= pages; page++)); do
    list="$work/list.changelog.$page"
    {
      echo '<ol class="changelog">'
      hide_others "$page" "$PAGE_SIZE" '  <li id="changelog-' <"$work/changelog.entries"
      echo '</ol>'
      pagination changelog "$page" "$pages"
    } >"$list"
    index_page changelog "$page" "$pages" "$list"
  done
  drop_pages_after changelog "$pages"

  # The feed links to wherever each entry is now. Its guid is where the entry
  # was first, so newer entries pushing it on don't show it again as unread.
  {
    put <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>changelog by eric zheng</title>
    <link>$SITE_URL/changelog</link>
    <description>updates to eric zheng&apos;s personal website</description>
    <language>en-NZ</language>
    <atom:link href="$SITE_URL/changelog.xml" rel="self" type="application/rss+xml" />
EOF
    n=0
    while IFS=$SEP read -r date text; do
      n=$((n + 1))
      text=$(esc "$text")
      text=${text//\'/&apos;}
      put <<EOF
    <item>
      <title>$date</title>
      <link>$SITE_URL$(page_path changelog $(((n - 1) / PAGE_SIZE + 1)))#changelog-$date</link>
      <guid isPermaLink="false">$SITE_URL/changelog#changelog-$date</guid>
      <pubDate>$(rfc822 "$date")</pubDate>
      <description>$text</description>
    </item>
EOF
    done <"$work/changelog.tsv"
    echo '  </channel>'
    echo '</rss>'
  } >"$out/changelog.xml"
}

# --- Books -------------------------------------------------------------------

# content/books.md, newest first: each finished book is a
# "## Title | Author | 2026-10-17" heading over Eric's review, in Markdown,
# which may be empty. Its cover is public/books/<slug>.jpg, the slug being the
# title in lower case without apostrophes and with a hyphen for each run of
# other characters (Ender’s Game is enders-game.jpg), and its 240px wide copy
# is in public/books/240/; make covers makes both. Writes books.tsv (slug,
# date, title, author, and the sizes of the cover and its copy) and one HTML
# file per review.
read_books() {
  local list=content/books.md title author date slug size small file i n=0 slugs=" " ids=" " reviews
  awk -v sep="$SEP" '
    function fail(message) { print "content/books.md: " message > "/dev/stderr"; failed = 1; exit 1 }
    /^## / {
      line = substr($0, 4); sub(/[ \t\r]+$/, "", line)
      if (line !~ /^[^|]+\|[^|]+\| *[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]$/)
        fail("\"## " line "\" should look like \"## Title | Author | 2026-10-17\"")
      split(line, part, "|")
      for (i = 1; i <= 3; i++) gsub(/^[ \t]+|[ \t]+$/, "", part[i])
      if (date != "" && part[3] > date) fail(part[1] " is newer than " title "; put it above")
      title = part[1]; date = part[3]
      print part[1] sep part[2] sep part[3]; next
    }
    date == "" && !/^[ \t\r]*$/ { fail("start with a book, like \"## Title | Author | 2026-10-17\"") }
    END { if (failed) exit 1 }' "$list" >"$work/books.list"
  : >"$work/books.tsv"
  while IFS=$SEP read -r title author date; do
    n=$((n + 1))
    slug=$(printf '%s' "$title" | tr '[:upper:]' '[:lower:]' | sed "s/’//g; s/'//g; s/[^a-z0-9][^a-z0-9]*/-/g; s/^-//; s/-\$//")
    [[ -n $slug ]] || fail "$list: $title needs a letter or digit in its title"
    file=public/books/$slug.jpg
    [[ -f $file ]] || fail "$list: save $title's cover as $file, then run make covers"
    [[ -f public/books/240/$slug.jpg ]] || fail "$list: $title's cover has no 240px copy; run make covers"
    size=$(jpeg_size "$file" "$list" "run make covers")
    small=$(jpeg_size "public/books/240/$slug.jpg" "$list" "run make covers")
    [[ $ids != *" $slug-$date "* ]] || fail "$list: $title appears twice on $date"
    ids+="$slug-$date " slugs+="$slug "
    printf '%s\n' "$slug$SEP$date$SEP$title$SEP$author$SEP${size% *}$SEP${size#* }$SEP${small#* }" >>"$work/books.tsv"
  done <"$work/books.list"
  for file in public/books/*.* public/books/240/*.*; do
    i=${file##*/}
    [[ $slugs == *" ${i%.jpg} "* && $i == *.jpg ]] || fail "$list: no book uses $file; delete it, or run make covers if it's a new cover"
  done
  # Reviews: one pandoc pass, each review what follows its <h2>.
  reviews=$(markdown /writing-assets /dev/null <"$list" | awk -v dir="$work" '/^<h2[ >]/ { n++; next } n { print > (dir "/review." n) } END { print n + 0 }')
  ((reviews == n)) || fail "$list: a review has a heading in it (a line of --- or === under text makes one); only books get headings"
}

# One book's line in the list: the day it was finished, the title (a button
# that opens the book), the author and "¶" if there's a review, and the cover
# that slips in beside the title when you point at it.
book_line() { # n slug date title author width height small_height
  local id=book-$2-$3 mark=""
  [[ -s $work/review.$1 ]] && mark=$'\n      <span class="mark"><span aria-hidden="true">¶</span><span class="sr-only">has a review</span></span>'
  put <<EOF
  <li>
    <time datetime="$3">$(long_date "$3")</time>
    <div class="line">
      <h2><button type="button" commandfor="$id" command="show-modal" aria-haspopup="dialog">$(esc "$4")</button></h2>
      <span class="author">$(esc "$5")</span>$mark
    </div>
    <img class="peek" src="/books/240/$2.jpg" width="240" height="$8" alt="" loading="lazy" fetchpriority="low" decoding="async">
  </li>
EOF
}

# A picked book: a dialog with the cover, straight and large, and a slip of
# paper beside it holding the title, author, date and review. HTML command
# buttons open and close it without JavaScript.
book_dialog() { # n slug date title author width height
  local id=book-$2-$3 ratio
  ratio=$(awk -v w="$6" -v h="$7" 'BEGIN { printf "%.4f", w / h }')
  put <<EOF
<dialog id="$id" class="book" aria-labelledby="$id-title">
  <button type="button" class="close" commandfor="$id" command="close">close <span aria-hidden="true">×</span></button>
  <div class="stage">
    <!-- Bare paper puts the book back. -->
    <button type="button" class="paper" commandfor="$id" command="close" tabindex="-1" aria-hidden="true"></button>
    <div class="picked" style="--ratio: $ratio">
      <img class="cover" src="/books/$2.jpg" width="$6" height="$7" alt="" loading="lazy" decoding="async">
      <div class="slip">
        <div>
          <h2 id="$id-title">$(esc "$4")</h2>
          <p class="by">$(esc "$5")</p>
        </div>
        <time datetime="$3">$(long_date "$3")</time>
EOF
  if [[ -s $work/review.$1 ]]; then
    echo '        <div class="review">'
    cat "$work/review.$1"
    echo '        </div>'
  fi
  put <<'EOF'
      </div>
    </div>
  </div>
</dialog>
EOF
}

# /books, BOOKS_PAGE_SIZE books a page: the list, the pagination row, and each
# book's dialog. Every page has every book, with the lines not on it hidden.
books() {
  local count pages page list n slug date title author width height small
  count=$(wc -l <"$work/books.tsv")
  pages=$(page_count "$count" "$BOOKS_PAGE_SIZE")
  : >"$work/books.lines"
  : >"$work/books.dialogs"
  n=0
  while IFS=$SEP read -r slug date title author width height small; do
    n=$((n + 1))
    book_line "$n" "$slug" "$date" "$title" "$author" "$width" "$height" "$small" >>"$work/books.lines"
    book_dialog "$n" "$slug" "$date" "$title" "$author" "$width" "$height" >>"$work/books.dialogs"
  done <"$work/books.tsv"
  for ((page = 1; page <= pages; page++)); do
    list="$work/list.books.$page"
    {
      echo '<ol class="books">'
      hide_others "$page" "$BOOKS_PAGE_SIZE" '  <li>' <"$work/books.lines"
      echo '</ol>'
      pagination books "$page" "$pages" "$BOOKS_PAGE_SIZE"
      cat "$work/books.dialogs"
    } >"$list"
    index_page books "$page" "$pages" "$list"
  done
  drop_pages_after books "$pages"
}

# --- Photos ------------------------------------------------------------------

# A JPEG's "width height", from its frame header. Fails on anything that isn't
# a JPEG, or that still has camera data (EXIF or XMP, which can say where the
# photo was taken), naming the list it's in ($2) and how to fix it ($3).
jpeg_size() {
  local size bytes
  # The frame header is usually in the first 4KB; read up to 64KB if not.
  for bytes in 4096 65536; do
    size=$(od -An -tu1 -v -N "$bytes" "$1" | awk -v limit="$bytes" '
      { for (i = 1; i <= NF; i++) b[n++] = $i }
      END {
        if (b[0] != 255 || b[1] != 216) { print "not-jpeg"; exit }
        for (at = 2; at + 9 < n; at += 2 + b[at + 2] * 256 + b[at + 3]) {
          if (b[at] != 255) { print "unknown"; exit }
          marker = b[at + 1]
          if (marker == 225) { print "camera-data"; exit }  # APP1
          if (marker >= 192 && marker <= 207 && marker != 196 && marker != 200 && marker != 204) {
            print b[at + 7] * 256 + b[at + 8], b[at + 5] * 256 + b[at + 6]; exit
          }
        }
        print (n == limit ? "more" : "unknown")
      }')
    [[ $size == more ]] || break
  done
  case $size in
  not-jpeg) fail "$2: $1 isn't a JPEG; $3" ;;
  camera-data) fail "$2: $1 still has camera data; $3" ;;
  unknown | more) fail "$2: couldn't read the size of $1" ;;
  esac
  printf '%s' "$size"
}

# A steady number from -1 to 1 for a piece of text (32-bit FNV-1a), to four
# places. It sets how a photo lies in the pile, so adding a photo never moves
# the others.
spread() {
  local text=$1 hash=2166136261 i code value
  for ((i = 0; i < ${#text}; i++)); do
    printf -v code '%d' "'${text:i:1}"
    hash=$((((hash ^ code) * 16777619) & 0xFFFFFFFF))
  done
  value=$((hash * 20000 / 4294967296 - 10000)) # in ten-thousandths
  if ((value < 0)); then printf -- '-'; value=$((-value)); fi
  printf '%d.%04d' $((value / 10000)) $((value % 10000))
}

# One <img> of a photo, with its smaller copies for the browser to choose from.
photo_img() { # file width height alt sizes [load_attr]
  local load=${6-loading="lazy"}
  printf '<img src="/photos/%s" srcset="/photos/320/%s 320w, /photos/640/%s 640w, /photos/%s %sw" sizes="%s" width="%s" height="%s" alt="%s"%s decoding="async">' \
    "$1" "$1" "$1" "$1" "$2" "$5" "$2" "$3" "$4" "${load:+ $load}"
}

# The About portrait, with the next three photos fanned behind it, and the
# sheet of every photo it opens (HTML and CSS, apart from public/js/fade-out.js).
# content/photos.md lists the photos in public/photos in order: each is a
# "## photo.jpg | alt text" heading over a line of Markdown, the caption that
# shows when the photo is picked. A "## stack" entry is photos of one event,
# one print on the sheet: its caption shows while they're fanned out, and the
# "### photo.jpg | alt text" entries under it are its photos, each with its
# own caption (or the stack's, if it has none).
photos() {
  local list=content/photos.md files=() alts=() widths=() heights=() headings=()
  local starts=() stacks=() heading=0 in_stack="" level file alt size n items i j k end
  local lie print_class ratio caption described stack_caption
  local portrait_sizes="(max-width: 599px) 96px, 160px" print_sizes="(max-width: 599px) 160px, 320px"
  awk '/^## / { exit } !/^[ \t\r]*$/ { exit 1 }' "$list" ||
    fail "$list: start with an entry, like \"## photo.jpg | alt\""
  awk '/^### / { print "3|" substr($0, 5); next } /^## / { print "2|" substr($0, 4) }' "$list" >"$work/photos.list"
  while IFS='|' read -r level file alt; do
    heading=$((heading + 1))
    trim file "$file"
    trim alt "$alt"
    if [[ $level == 2 && $file == stack ]]; then
      ((${#starts[@]})) || fail "$list: the first entry is the portrait, so it can't be a stack"
      starts+=("${#files[@]}") stacks+=("$heading") in_stack=1
      continue
    fi
    if [[ $level == 3 ]]; then
      [[ -n $in_stack ]] || fail "$list: $file is a ### entry, so it goes under a \"## stack\""
    else
      starts+=("${#files[@]}") stacks+=(0) in_stack=""
    fi
    [[ -n $alt ]] || fail "$list: $file needs alt text: describe the photo after a |"
    for ((i = 0; i < ${#files[@]}; i++)); do
      [[ ${files[i]} != "$file" ]] || fail "$list: $file appears twice"
    done
    [[ -f public/photos/$file ]] || fail "$list: public/photos/$file is missing"
    [[ -f public/photos/320/$file && -f public/photos/640/$file ]] ||
      fail "$list: $file has no smaller copies; run make photos"
    size=$(jpeg_size "public/photos/$file" "$list" "add it with make photos")
    files+=("$file") alts+=("$(esc "$alt")") widths+=("${size% *}") heights+=("${size#* }") headings+=("$heading")
  done <"$work/photos.list"
  ((${#files[@]})) || fail "$list: list at least one photo"
  for file in public/photos/*; do
    [[ -f $file ]] || continue
    for ((i = 0; i < ${#files[@]}; i++)); do [[ ${files[i]} == "${file##*/}" ]] && continue 2; done
    fail "$list: list or delete $file"
  done
  n=${#files[@]} items=${#starts[@]}
  starts+=("$n") # the photos of print j run from starts[j] to starts[j + 1]
  for ((j = 0; j < items; j++)); do
    ((stacks[j] == 0 || starts[j + 1] - starts[j] > 1)) ||
      fail "$list: a \"## stack\" needs two photos or more under it, each a ### entry"
  done

  # Captions: one pandoc pass, each caption what follows its heading.
  markdown /photos /dev/null <"$list" | awk -v dir="$work" '/^<h[23][ >]/ { n++; next } n { print > (dir "/caption." n) }'

  if ((n == 1)); then
    echo '  <figure class="portrait">'
    echo "    $(photo_img "${files[0]}" "${widths[0]}" "${heights[0]}" "${alts[0]}" "$portrait_sizes" "")"
    printf '    <figcaption>%s</figcaption>\n' "$(cat "$work/caption.1" 2>/dev/null)"
    echo '  </figure>'
    return
  fi

  # HTML command buttons open and close the dialog without JavaScript.
  echo '  <figure class="portrait">'
  echo '    <button type="button" class="fan" commandfor="photos" command="show-modal" aria-haspopup="dialog" aria-describedby="photos-hint">'
  for ((j = (items > 3 ? 3 : items - 1); j >= 1; j--)); do
    i=${starts[j]}
    echo "      $(photo_img "${files[i]}" "${widths[i]}" "${heights[i]}" "" "$portrait_sizes" "")"
  done
  echo "      $(photo_img "${files[0]}" "${widths[0]}" "${heights[0]}" "${alts[0]}" "$portrait_sizes" "")"
  echo '    </button>'
  echo '    <figcaption id="photos-hint">click to see more photos</figcaption>'
  echo '  </figure>'
  echo '  <dialog id="photos" class="sheet" aria-label="more photos">'
  echo '    <button type="button" class="close" commandfor="photos" command="close">close <span aria-hidden="true">×</span></button>'
  echo "    <form class=\"pile\" style=\"--count: $items\">"
  echo '      <!-- Bare paper closes the sheet, or puts a picked photo back. -->'
  echo '      <button type="button" class="paper" commandfor="photos" command="close" tabindex="-1" aria-hidden="true"></button>'
  echo '      <button type="reset" class="paper" tabindex="-1" aria-hidden="true"></button>'
  for ((j = 0; j < items; j++)); do
    i=${starts[j]} end=${starts[j + 1]}
    ratio=$(awk -v w="${widths[i]}" -v h="${heights[i]}" 'BEGIN { printf "%.4f", w / h }')
    if ((j == 0)); then
      lie="--size: 2; --x: 0; --y: 0; --turn: -0.25" print_class="print me"
    else
      lie="--size: $(spread "${files[i]} size"); --x: $(spread "${files[i]} x"); --y: $(spread "${files[i]} y"); --turn: $(spread "${files[i]} turn")" print_class=print
    fi
    if ((stacks[j] == 0)); then
      photo_caption "$i" ""
      echo "      <div class=\"item\" style=\"--i: $j; --ratio: $ratio; $lie\">"
      echo "        <input type=\"radio\" name=\"photo\" id=\"photo-$i\" class=\"radio\"$described>"
      echo "        <label for=\"photo-$i\" class=\"$print_class\">$(photo_img "${files[i]}" "${widths[i]}" "${heights[i]}" "${alts[i]}" "$print_sizes" 'loading="lazy" fetchpriority="low"')</label>"
      photo_focus "$i" "        "
      echo '      </div>'
      continue
    fi

    # A stack: a print with the next two photos askew behind the first.
    # Picked, it fans all its photos out over the sheet, each one to pick.
    stack_caption="" described=""
    if [[ -s $work/caption.${stacks[j]} ]]; then
      stack_caption=$(cat "$work/caption.${stacks[j]}") described=" aria-describedby=\"caption-stack-$j\""
    fi
    echo "      <div class=\"item stack\" style=\"--i: $j; --ratio: $ratio; --n: $((end - i)); $lie\">"
    echo "        <input type=\"radio\" name=\"photo\" id=\"stack-$j\" class=\"radio\"$described>"
    echo "        <label for=\"stack-$j\" class=\"$print_class\">"
    for ((k = (end - i > 3 ? i + 2 : end - 1); k > i; k--)); do
      echo "          $(photo_img "${files[k]}" "${widths[k]}" "${heights[k]}" "" "$print_sizes" 'loading="lazy" fetchpriority="low"')"
    done
    echo "          $(photo_img "${files[i]}" "${widths[i]}" "${heights[i]}" "${alts[i]}" "$print_sizes" 'loading="lazy" fetchpriority="low"')"
    echo '        </label>'
    echo '        <div class="spread">'
    echo '          <!-- Bare paper folds the photos back up, or puts a picked one back. -->'
    echo '          <button type="reset" class="back" tabindex="-1" aria-hidden="true"></button>'
    echo "          <label for=\"stack-$j\" class=\"back\" aria-hidden=\"true\"></label>"
    echo '          <div class="hand">'
    for ((k = i; k < end; k++)); do
      ratio=$(awk -v w="${widths[k]}" -v h="${heights[k]}" 'BEGIN { printf "%.4f", w / h }')
      photo_caption "$k" "$stack_caption"
      # --k: where it lies in the fan, from -1 to 1 for three photos.
      echo "            <div class=\"photo\" style=\"--k: $(awk -v k=$((2 * (k - i) - (end - i - 1))) 'BEGIN { print k / 2 }'); --ratio: $ratio\">"
      echo "              <input type=\"radio\" name=\"photo\" id=\"photo-$k\" class=\"radio\"$described>"
      echo "              <label for=\"photo-$k\" class=\"card\">$(photo_img "${files[k]}" "${widths[k]}" "${heights[k]}" "${alts[k]}" "$print_sizes" 'loading="lazy" fetchpriority="low"')</label>"
      photo_focus "$k" "              "
      echo '            </div>'
    done
    echo '          </div>'
    [[ -z $stack_caption ]] || echo "          <div class=\"slip\" id=\"caption-stack-$j\">$stack_caption</div>"
    echo '        </div>'
    echo '      </div>'
  done
  echo '    </form>'
  echo '  </dialog>'
}

# For photos(): sets caption to photo $1's caption, or to $2 if it has none,
# and described to the attribute that points its radio button at it.
photo_caption() {
  caption=$2 described=""
  [[ ! -s $work/caption.${headings[$1]} ]] || caption=$(cat "$work/caption.${headings[$1]}")
  [[ -z $caption ]] || described=" aria-describedby=\"caption-$1\""
}

# For photos(): photo $1 brought forward, straight and large, with its caption
# on a slip, indented by $2.
photo_focus() {
  echo "$2<div class=\"focus\">"
  echo "$2  <figure>"
  echo "$2    $(photo_img "${files[$1]}" "${widths[$1]}" "${heights[$1]}" "" "(max-width: 599px) 90vw, 640px")"
  [[ -z $caption ]] || echo "$2    <figcaption id=\"caption-$1\">$caption</figcaption>"
  echo "$2  </figure>"
  echo "$2</div>"
}

# --- Pages ---------------------------------------------------------------------

# The pages in pages/ named (pages/about.html), or all of them, but the
# indexes: Home, About, Contents, Friends, 404.
static_pages() {
  local source name path target
  (($#)) || set -- pages/*.html
  for source in "$@"; do
    name=${source#pages/}
    name=${name%.html}
    case $name in
    blog | leetcode | changelog | books) continue ;; # the indexes, built with their lists
    esac
    page_fields "$source"
    case $name in
    index) path=/ target=$out/index.html ;;
    404) path=/404 target=$out/404.html ;; # Vercel shows it for unknown paths
    *) path=/$name target=$out/$name/index.html ;;
    esac
    mkdir -p "${target%/*}"
    {
      if [[ $page_layout == home ]]; then
        page_start "Eric Zheng" / "personal site of eric zheng, based in auckland, new zealand" "$page_css" "$page_js"
        echo '<body>'
        page_body "$source"
        printf '</body>\n</html>\n'
      elif [[ $page_layout == bare ]]; then
        page_body "$source"
      else
        page_start "$page_title | Eric Zheng" "$path" "$page_description" "$page_css" "$page_js"
        reading_start "$page_nav" "$page_main" "$name"
        if [[ $name == about ]]; then
          [[ -f $work/photos.html ]] || photos >"$work/photos.html" # an update makes it first
          page_body "$source" photos "$work/photos.html"
        else
          page_body "$source"
        fi
        reading_end
      fi
    } >"$target"
  done
}

sitemap() {
  local path collection slug date rest
  {
    echo '<?xml version="1.0" encoding="UTF-8"?>'
    echo '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'
    for path in "" /about /blog /contents /changelog /leetcode /leetcode/easy /leetcode/medium /leetcode/hard /friends /books; do
      [[ -f $out$path/index.html ]] || continue # a difficulty with no solutions has no page
      printf '<url>\n<loc>%s</loc>\n</url>\n' "$SITE_URL$path"
    done
    for collection in blog leetcode; do
      while IFS=$SEP read -r c slug date rest; do
        [[ $c == "$collection" ]] || continue
        printf '<url>\n<loc>%s</loc>\n<lastmod>%s</lastmod>\n</url>\n' "$SITE_URL/$c/$slug" "$date"
      done <"$work/posts.tsv"
    done
    echo '</urlset>'
  } >"$out/sitemap.xml"
}

# Whether a file's name is an image's.
is_image() {
  local yes=1
  shopt -s nocasematch
  case $1 in *.png | *.jpg | *.jpeg | *.gif | *.webp | *.avif) yes=0 ;; esac
  shopt -u nocasematch
  return $yes
}

# Images beside the Markdown in content/ (any of sources), served from
# /writing-assets/.
writing_assets() {
  local file target
  for file in "${sources[@]}"; do
    if [[ $file == content/* ]] && is_image "$file"; then
      target=$out/writing-assets/${file#content/}
      mkdir -p "${target%/*}"
      cp "$file" "$target"
    fi
  done
}

# --- Build -------------------------------------------------------------------

# Every file the site is built from, with its checksum, a line each. A build
# that works keeps the list in out.sources, and the posts it read in
# out.posts.tsv, so an update can tell what has changed since.
add_sources() {
  local file
  for file in "$1"/*; do
    if [[ -d $file ]]; then add_sources "$file"; else sources+=("$file"); fi
  done
}
# One build at a time: an update from make serve and a make in another
# terminal would otherwise both change out/. The lock is a link naming the
# build that holds it, made in one step; one left by a build that died is
# taken over.
until ln -s "build-$$" out.lock 2>/dev/null; do
  holder=$(readlink out.lock 2>/dev/null || true)
  if [[ -n $holder ]] && ! kill -0 "${holder#build-}" 2>/dev/null; then rm -f out.lock; else sleep 0.1; fi
done
locked=1

sources=(build.sh)
add_sources content
add_sources pages
shopt -s dotglob # public/ is copied whole, hidden files (like .well-known/) too
add_sources public
shopt -u dotglob
cksum "${sources[@]}" >"$work/sources"
load_asset_versions
keep_sources() {
  cp "$work/sources" out.sources
  if [[ -f $work/posts.tsv ]]; then cp "$work/posts.tsv" out.posts.tsv; fi
}

# make serve runs build.sh --update, which redoes in out/ only the pages that
# show the files changed since the last build, in a fraction of a second:
#   a post            its page, and if its title, date or summary changed, or
#                     it's new or gone, its collection's indexes, the sitemap
#                     and the pages of the posts either side of it
#   the changelog, books.md, photos.md, a page in pages/    those pages
#   a file in public/, an image in content/    copied (and a cover or photo
#                     redoes Books or About)
# A change to build.sh builds the whole site. So does --update without out/.
whole=1
if [[ ${1:-} == --update && -d out && -f out.sources && -f out.posts.tsv ]]; then
  whole='' changed=() posts=() checks=() copies=() pages=() asset_swaps=() read_them='' redo_changelog='' redo_books='' redo_about='' want=''
  # The files whose line is new, different or gone.
  while IFS= read -r file; do
    changed+=("$file")
    case $file in
    build.sh) whole=1 ;;
    content/blog/*/index.md | content/leetcode/*.md) posts+=("$file") read_them=1 ;;
    content/changelog.md) redo_changelog=1 ;;
    content/books.md) redo_books=1 ;;
    content/photos.md) redo_about=1 ;;
    content/*.md) ;;
    content/*) if is_image "$file"; then copies+=("$file") read_them=1; fi ;;
    pages/blog.html | pages/leetcode.html) read_them=1 ;;
    pages/changelog.html) redo_changelog=1 ;;
    pages/books.html) redo_books=1 ;;
    pages/about.html) redo_about=1 ;;
    pages/*.html) if [[ -f $file ]]; then pages+=("$file"); else whole=1; fi ;;
    public/books/*) copies+=("$file") redo_books=1 ;;
    public/photos/*) copies+=("$file") redo_about=1 ;;
    public/css/*.css | public/js/*.js)
      copies+=("$file")
      if [[ -f $file ]]; then
        old_ver=$(awk -v f="$file" '$3 == f { print $1 "-" $2; exit }' out.sources)
        if [[ -n $old_ver ]]; then
          asset_swaps+=("/${file#public/}?v=$old_ver|$(asset_url "${file#public/}")")
        else
          whole=1
        fi
      else
        whole=1
      fi
      ;;
    public/*) copies+=("$file") ;;
    esac # anything else, like an editor's backup file, the site doesn't use
    case $file in
    content/blog/*/index.md | content/leetcode/*.md | content/changelog.md | content/books.md | content/photos.md)
      if [[ -f $file ]]; then checks+=("$file"); fi
      ;;
    esac
  done < <(awk '
    function path(line) { sub(/^[^ ]+ [^ ]+ /, "", line); return line }
    NR == FNR { old[path($0)] = $0; next }
    { file = path($0); if (old[file] != $0) print file; delete old[file] }
    END { for (file in old) print file }' out.sources "$work/sources" | sort)
  ((${#changed[@]})) || exit 0
fi

if [[ -z $whole ]]; then
  out=out
  # Read and check everything first, so a mistake changes nothing.
  check_pages # quick enough to check every page each time
  ((${#checks[@]} == 0)) || check_markdown "${checks[@]}"
  if [[ -n $read_them ]]; then read_posts; fi
  if [[ -n $redo_changelog ]]; then read_changelog; fi
  if [[ -n $redo_books ]]; then read_books; fi
  if [[ -n $redo_about ]]; then photos >"$work/photos.html"; fi

  writing=1
  for file in ${copies[@]+"${copies[@]}"}; do
    case $file in public/*) target=out/${file#public/} ;; *) target=out/writing-assets/${file#content/} ;; esac
    if [[ -f $file ]]; then
      mkdir -p "${target%/*}" && cp "$file" "$target"
    else
      rm -f "$target"
      # Its folder too, if now empty and a whole build wouldn't make it.
      if [[ $file == content/* || ! -d ${file%/*} ]]; then rmdir "${target%/*}" 2>/dev/null || true; fi
    fi
  done
  if [[ -n $read_them ]]; then
    for file in ${posts[@]+"${posts[@]}"}; do
      post=${file#content/} post=${post%/index.md} post=${post%.md} # blog/<slug>
      if [[ -f $file ]]; then want+=" $post"; else rm -rf "out/$post"; fi
    done
    # And the posts whose neighbours changed: a post's page links to both.
    want+=$(awk -F "$SEP" 'NR == FNR { old[$0] = 1; next } !($0 in old) { printf " %s/%s", $1, $2 }' \
      <(neighbours out.posts.tsv) <(neighbours "$work/posts.tsv"))
    awk -F "$SEP" -v want="$want " 'index(want, " " $1 "/" $2 " ")' "$work/posts.tsv" >"$work/posts.changed"
    articles "$work/posts.changed"
    # The collections whose list is different: a title, date or summary, or a
    # post that's new or gone. Changed copy above a list redoes it too.
    for collection in blog leetcode; do
      if [[ " ${changed[*]} " == *" pages/$collection.html "* ]] ||
        ! cmp -s <(awk -F "$SEP" -v c="$collection" '$1 == c' out.posts.tsv) <(awk -F "$SEP" -v c="$collection" '$1 == c' "$work/posts.tsv"); then
        post_indexes "$collection"
      fi
    done
    cmp -s out.posts.tsv "$work/posts.tsv" || sitemap
  fi
  if [[ -n $redo_changelog ]]; then changelog; fi
  if [[ -n $redo_books ]]; then books; fi
  if [[ -n $redo_about ]]; then pages+=(pages/about.html); fi
  ((${#pages[@]} == 0)) || static_pages "${pages[@]}"
  ((${#asset_swaps[@]} == 0)) || refresh_asset_urls out
  keep_sources
  echo "Updated out/ for ${changed[*]}."
  exit 0
fi

rm -rf "$out"
mkdir -p "$out"
check_pages
# The check takes a while, so the rest of the build goes on beside it.
check_markdown content/blog/*/index.md content/leetcode/*.md content/changelog.md content/photos.md content/books.md &
checking=$!
read_posts
read_changelog
read_books
cp -R public/. "$out/"
writing_assets
articles "$work/posts.tsv"
post_indexes blog leetcode
changelog
books
static_pages
sitemap
wait "$checking" || exit 1
# Two renames, so make serve never shows half a site (finish puts the last one
# back if this is stopped between them). A build that fails stops before
# this and leaves the last site that built.
if [[ -d out ]]; then mv out "out.old.$$"; fi
mv "$out" out
rm -rf "out.old.$$"
keep_sources
echo "Built $(wc -l <"$work/posts.tsv" | tr -d ' ') posts, $(wc -l <"$work/changelog.tsv" | tr -d ' ') changelog entries and $(wc -l <"$work/books.tsv" | tr -d ' ') books into out/."
