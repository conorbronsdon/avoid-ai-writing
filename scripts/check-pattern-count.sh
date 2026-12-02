#!/usr/bin/env bash
# Guard against count drift in the README. Both counts are derived facts, so each
# lives in exactly one user-facing place and is asserted against references/patterns.md here:
#
#   "**NN pattern categories**"        <- the detection catalog
#   "**NN-entry word replacement table"  <- the Tier 1/2/3 word tables
#
# Run in CI so adding a pattern or a word without bumping the README is a red
# check, not silent rot.
#
# The awk programs below use only optional atoms (for example three optional
# spaces instead of an interval quantifier): mawk, the default awk on Debian
# and Ubuntu, rejects interval quantifiers in some versions. Keep both awk
# programs free of them so this guard behaves the same under gawk and mawk.
set -euo pipefail

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
skill="$repo_root/references/patterns.md"
readme="$repo_root/README.md"

# Detection categories = the `###` entries under "## What to remove or fix",
# minus the writer-side tests (judgment checks with no detectable form):
# paragraph-reshuffle immunity, treadmill effect, and rewrite-vs-patch.
# Lines inside fenced code blocks and HTML comments are skipped, as the
# catalog contract in detector/categories.test.js skips them, so a quoted
# example heading is not counted.
detection_count="$(awk '
  # Lines end at LF, CR or CRLF, as in the contract.
  BEGIN { RS = "\r\n|\r|\n"; setext_ok = 1 }
  # Three or more of one of "-", "*", "_", with only spaces and tabs between,
  # indented at most three spaces: a thematic break.
  function thematic(l,   c, t) {
    if (l !~ /^ ? ? ?[-*_]/) return 0
    t = l; gsub(/[ \t]/, "", t)
    c = substr(t, 1, 1)
    if (length(t) < 3) return 0
    gsub("[" c "]", "", t)
    return t == ""
  }
  # Columns taken by s, with tabs stopping every 4 columns.
  function colw(s,   i, w) {
    w = 0
    for (i = 1; i <= length(s); i++) w += (substr(s, i, 1) == "\t") ? 4 - (w % 4) : 1
    return w
  }
  # The column a list item opened on line l starts its content at: after
  # the marker and the spaces that follow it, or one column after the marker
  # when nothing or more than 4 columns of space follow it.
  function item_column(l,   lead, mlen, prefix, gap, markend, content) {
    match(l, /^ */); lead = RLENGTH
    if (substr(l, lead + 1, 1) ~ /[-*+]/) mlen = 1
    else { match(substr(l, lead + 1), /^[0-9]+/); mlen = RLENGTH + 1 }
    prefix = substr(l, 1, lead + mlen)
    match(substr(l, lead + mlen + 1), /^[ \t]*/); gap = substr(l, lead + mlen + 1, RLENGTH)
    markend = colw(prefix); content = colw(prefix gap)
    if (substr(l, lead + mlen + RLENGTH + 1) == "" || content - markend > 4) return markend + 1
    return content
  }
  # The start of an HTML block that can interrupt a paragraph (CommonMark
  # types 1 to 6), so it is never a lazy continuation line.
  function html_interrupt(t) {
    t = tolower(t)
    if (t ~ /^ ? ? ?<(script|pre|style|textarea)([ \t>]|$)/) return 1
    if (t ~ /^ ? ? ?<(!--|[?]|![a-z]|![[]cdata[[])/) return 1
    return (t ~ /^ ? ? ?<\/?(address|article|aside|base|basefont|blockquote|body|caption|center|col|colgroup|dd|details|dialog|dir|div|dl|dt|fieldset|figcaption|figure|footer|form|frame|frameset|h[1-6]|head|header|hr|html|iframe|legend|li|link|main|menu|menuitem|nav|noframes|ol|optgroup|option|p|param|search|section|summary|table|tbody|td|tfoot|th|thead|title|tr|track|ul)([ \t>]|\/>|$)/)
  }
  # Whether t, the content of a list item or block quote, starts a paragraph
  # that a later lazy line could continue. A quote or a list marker is looked
  # through to the content it holds, as startsParagraph() does.
  function starts_para(t,   lead, mlen, marker, rest, g) {
    if (t ~ /^[ \t]*$/ || t ~ /^( ? ? ?\t|    )/) return 0
    if (t ~ /^ ? ? ?##?#?#?#?#?([ \t]|$)/ || thematic(t) || t ~ /^ ? ? ?(```|~~~)/ || html_interrupt(t)) return 0
    if (t ~ /^ ? ? ?>/) { sub(/^ ? ? ?> ?/, "", t); return starts_para(t) }
    if (t ~ /^ ? ? ?([-*+]|[0-9][0-9]?[0-9]?[0-9]?[0-9]?[0-9]?[0-9]?[0-9]?[0-9]?[.)])([ \t]|$)/) {
      match(t, /^ */); lead = RLENGTH
      if (substr(t, lead + 1, 1) ~ /[-*+]/) mlen = 1
      else { match(substr(t, lead + 1), /^[0-9]+/); mlen = RLENGTH + 1 }
      marker = substr(t, 1, lead + mlen); rest = substr(t, lead + mlen + 1)
      match(rest, /^[ \t]*/); g = RLENGTH
      if (substr(rest, g + 1) == "" || colw(marker substr(rest, 1, g)) - colw(marker) > 4) return 0
      return starts_para(substr(rest, g + 1))
    }
    return 1
  }
  # Whether a list item or quote opened on line l may interrupt a paragraph:
  # a list item only when it is a bullet or starts at 1, and is not empty.
  function can_interrupt(l,   t) {
    if (l ~ /^ ? ? ?>/) return 1
    t = l; sub(/^ */, "", t)
    if (t ~ /^[-*+]/) return (substr(t, 2) !~ /^[ \t]*$/)
    if (t !~ /^0*1[.)]/) return 0
    sub(/^[0-9]+[.)]/, "", t)
    return (t !~ /^[ \t]*$/)
  }
  # A fence or comment line ends any paragraph, as a blank line does.
  function reset_block() { para = 0; setext_ok = 1; table = 0 }
  fence != "" {
    if ($0 ~ /^ ? ? ?(```+|~~~+)[ \t]*$/) {
      marker = $0; sub(/^ */, "", marker); sub(/[ \t]*$/, "", marker)
      if (substr(marker, 1, 1) == substr(fence, 1, 1) && length(marker) >= length(fence)) fence = ""
    }
    reset_block()
    next
  }
  incomment {
    if (index($0, "-->")) incomment = 0
    reset_block()
    next
  }
  /^ ? ? ?(```+|~~~+)/ {
    marker = $0; sub(/^ */, "", marker)
    run = substr(marker, 1, 1); n_run = 0
    while (substr(marker, n_run + 1, 1) == run) n_run++
    info = substr(marker, n_run + 1)
    if (!(run == "`" && index(info, "`"))) {
      fence = substr(marker, 1, n_run)
      # The fence starts a block, so it closes the items it starts left of.
      match($0, /^[ \t]*/); indent = colw(substr($0, 1, RLENGTH))
      while (depth > 0 && indent < item[depth]) depth--
      prose = 0
      next
    }
  }
  # Read the line with each comment turned into spaces, as the contract
  # does, so a heading written after a comment on the same line is indented
  # past where it would render. A comment that opens and stays open hides
  # the rest of the line and the lines after it; the text before it is
  # still read. Headings may be indented up to three spaces.
  {
    line = $0
    while ((s = index(line, "<!--")) > 0) {
      e = index(substr(line, s + 4), "-->")
      # Right after a heading marker or a run of underline or break
      # characters ("###<!-- x -->Title", "---<!-- x -->"), fill with "x":
      # the line renders as paragraph text, and spaces would make it a
      # heading, an underline or a break. Left open there, leave an "x".
      marked = (substr(line, 1, s - 1) ~ /^ ? ? ?(#+|[-=*_][-=*_ \t]*)$/)
      if (e == 0) {
        line = substr(line, 1, s - 1) (marked ? "x" : "")
        incomment = 1; break
      }
      pad = sprintf("%" (e + 6) "s", "")
      if (marked) gsub(/ /, "x", pad)
      line = substr(line, 1, s - 1) pad substr(line, s + 4 + e + 2)
    }
  }
  # A level-one or level-two heading ends the catalog, read with the
  # state machine of levelTwoBoundaries() in detector/categories.test.js:
  # an ATX "#" or "##" line, or a Setext underline under paragraph text
  # that no list item, quote or table holds. A heading inside a list item
  # is not a boundary: depth counts the open items and item[] holds their
  # content columns; a line indented less than the column of an item closes
  # it, unless it is a lazy line continuing the paragraph of that item
  # (#502). prose is set when the previous line was paragraph text.
  {
    boundary = 0
    if (line ~ /^[ \t]*$/) {
      # A comment that hid the whole line still starts a block, so it closes
      # the items it starts left of.
      if ($0 !~ /^[ \t]*$/) {
        match($0, /^[ \t]*/); indent = colw(substr($0, 1, RLENGTH))
        while (depth > 0 && indent < item[depth]) depth--
      }
      reset_block(); prose = 0
    }
    else {
      container = (line ~ /^ ? ? ?(>|[-*+]([ \t]|$)|[0-9][0-9]?[0-9]?[0-9]?[0-9]?[0-9]?[0-9]?[0-9]?[0-9]?[.)]([ \t]|$))/)
      lazy = prose && line !~ /^ ? ? ?##?#?#?#?#?([ \t]|$)/ && line !~ /^ ? ? ?(=+|-+)[ \t]*$/ && !thematic(line) && !container && !html_interrupt(line)
      match(line, /^[ \t]*/); indent = colw(substr(line, 1, RLENGTH))
      # A marker that may not interrupt the paragraph it would otherwise
      # continue is paragraph text.
      continues = (para > 0 || prose) && (depth == 0 || indent >= item[depth]) && container && !can_interrupt(line)
      while (depth > 0 && indent < item[depth] && !lazy) depth--
      prose = 0
      if (line ~ /^ ? ? ?##?([ \t]|$)/) { if (depth == 0) boundary = 1; para = 0; setext_ok = 1; table = 0 }
      else if (line ~ /^ ? ? ?##?#?#?#?#?([ \t]|$)/) { para = 0; setext_ok = 1; table = 0 }
      else if (table) { }
      else if (line ~ /^ ? ? ?(=+|-+)[ \t]*$/ && para > 0 && setext_ok) { if (depth == 0) boundary = 1; para = 0 }
      else if (line ~ /^ ? ? ?(=+|-+)[ \t]*$/ || thematic(line)) { para = 0; setext_ok = 1 }
      else if (para > 0 && index(line, "|") && line ~ /^ ? ? ?\|?[ \t]*:?-+:?[ \t]*(\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/) table = 1
      else if (container && !continues) {
        if (line !~ /^ ? ? ?>/) item[++depth] = item_column(line)
        prose = starts_para(line)
        para = 0; setext_ok = 0
      }
      else if (para == 0 && line ~ /^( ? ? ?\t|    )/) { }
      else { para++; prose = 1 }
    }
  }
  line ~ /^ ? ? ?##[ \t]+What to remove or fix/ { inside = 1; next }
  boundary { inside = 0 }
  inside && line ~ /^ ? ? ?###[ \t]/ {
    if (line ~ /\(structure test\)/) next
    if (line ~ /\(content test\)/) next
    if (line ~ /^ ? ? ?###[ \t]+When to rewrite from scratch/) next
    n++
  }
  END { print n + 0 }
' "$skill")"

# The single user-facing count literal.
readme_count="$(sed -n 's/.*\*\*\([0-9][0-9]*\) pattern categories\*\*.*/\1/p' "$readme" | head -n1)"

if [ -z "$readme_count" ]; then
  echo "could not find the '**NN pattern categories**' bullet in README.md" >&2
  exit 1
fi

if [ "$detection_count" != "$readme_count" ]; then
  echo "pattern-count drift: references/patterns.md has $detection_count detection categories, README says $readme_count" >&2
  echo "Update the '**NN pattern categories**' bullet in README.md to $detection_count (or fix references/patterns.md)." >&2
  exit 1
fi

echo "pattern count in sync: $detection_count"

# The count has one same-repo copy: AGENTS.md's "don't restate it" sentence
# quotes the README bullet. .ssot.yaml tracks that copy, but the manifest only
# runs on release / weekly cron (promo-drift), so a same-repo edit could sit
# stale for up to a week. Asserting it in CI closes the window. Extraction is
# grep -o + head, which takes the FIRST match in file order — the same match
# a standard first-match regex engine reading .ssot.yaml's pattern would take
# (a greedy sed s/.*…/ would silently take the LAST match on a line instead).
agentsmd="$repo_root/AGENTS.md"

if [ ! -f "$agentsmd" ]; then
  echo "AGENTS.md not found — it carries a tracked copy of the pattern count (.ssot.yaml)." >&2
  echo "If it was deliberately removed, drop the copy from .ssot.yaml and this check together." >&2
  exit 1
fi

agents_count="$(grep -o 'README "[0-9][0-9]* pattern categories" bullet' "$agentsmd" | head -n1 | tr -cd '0-9' || true)"

if [ -z "$agents_count" ]; then
  echo "could not find the 'README \"NN pattern categories\" bullet' sentence in AGENTS.md" >&2
  echo "If the sentence was reworded, update this check AND the AGENTS.md copy in .ssot.yaml together." >&2
  exit 1
fi

if [ "$agents_count" != "$detection_count" ]; then
  echo "pattern-count drift: AGENTS.md quotes $agents_count, references/patterns.md derives $detection_count" >&2
  echo "Update the count in AGENTS.md's pattern-count sentence to $detection_count." >&2
  exit 1
fi

echo "AGENTS.md copy in sync: $agents_count"

# Word-table entries = data rows across the Tier 1/2/3 word tables. The Tier 3
# *phrases* table is counted separately in the README bullet, so it is excluded.
#
# Header rows are identified positionally — a table's header is the row before
# its `|---|---|` separator — rather than by label. The tables do not agree on a
# label (Tier 1/2 use "| Replace | With |", Tier 3 uses "| Word | What to do |"),
# and matching a hardcoded label silently counts the others' headers as data.
read -r t1 t2 t3 <<EOF
$(awk '
  /^#### Tier 1 — /      { t = 1; sep = 0; next }
  /^#### Tier 2 — /      { t = 2; sep = 0; next }
  /^#### Tier 3 — /      { t = 3; sep = 0; next }
  /^#### Tier 3 phrases/ { t = 0; next }
  # A tier can hold more than one table (Tier 1 splits into 1A markers and 1B
  # clarity edits). Reset the positional header detector at each sub-heading,
  # or the header row of the second table gets counted as data.
  # NB: no apostrophes in this block. The awk program is single-quoted, so one
  # would close the quote and break the command substitution.
  /^##### / { sep = 0; next }
  /^#### / || /^### / || /^## / { t = 0; next }
  t && /^\|/ {
    if ($0 ~ /^\|[-: ]*\|[-: ]*\|?[-: ]*$/) { sep = 1; next }   # separator row
    if (!sep) next                                              # header row
    n[t]++
  }
  END { printf "%d %d %d\n", n[1] + 0, n[2] + 0, n[3] + 0 }
' "$skill")
EOF

# Each tier must be non-empty. A zero means the scoping above stopped matching
# that tier's heading (renamed, or the em-dash changed) — not that every entry
# was deleted. Fail with a distinct message so nobody "fixes" a broken counter
# by pasting its wrong number into the README.
for tier in 1 2 3; do
  eval "count=\$t$tier"
  if [ "$count" -eq 0 ]; then
    echo "word-table counter found 0 entries in Tier $tier — it has stopped matching" >&2
    echo "that tier's '#### Tier N — ...' heading in references/patterns.md." >&2
    echo "Fix the counter in $0, do not edit README.md." >&2
    exit 1
  fi
done

word_count=$((t1 + t2 + t3))

readme_words="$(sed -n 's/.*\*\*\([0-9][0-9]*\)-entry word replacement table.*/\1/p' "$readme" | head -n1)"

if [ -z "$readme_words" ]; then
  echo "could not find the '**NN-entry word replacement table**' bullet in README.md" >&2
  exit 1
fi

if [ "$word_count" != "$readme_words" ]; then
  echo "word-table drift: references/patterns.md has $word_count word entries ($t1 + $t2 + $t3), README says $readme_words" >&2
  echo "Update the '**NN-entry word replacement table**' bullet in README.md to $word_count (or fix references/patterns.md)." >&2
  exit 1
fi

echo "word-table count in sync: $word_count ($t1 + $t2 + $t3)"
