# Preservation validator

The engine also ships a preservation validator. `detector/validate.js` checks
protected content and structure, including code, frontmatter, blockquotes,
tables, inline code, URLs, paths, and headings. The default gate also blocks
residual pattern growth for compatibility; that quality signal does not prove
content damage. Editorial workflows use the advisory policy:

```bash
node detector/validate.js --residual-policy warn before.md after.md
```

After `npm install avoid-ai-writing-detector`, the same command is:

```bash
node node_modules/avoid-ai-writing-detector/detector/validate.js --residual-policy warn before.md after.md
```

Mechanical errors still fail. Warnings and residual findings remain visible
for review.

## Changes to claims

A sentence that reappears word for word, even elsewhere, keeps its claim.
Each rewritten copy accounts for one source copy. The checks below compare
the remaining prose and skip ambiguous matches, such as two different
speakers making exactly the same claim. All findings in this section are
advisory. Inspect the source before accepting or undoing an edit.

| Code | Example that warrants review |
|---|---|
| `roles-reversed` | “Acme paid Orbit” becomes “Orbit paid Acme”. Both names must be single capitalized words around a supported verb. |
| `figures-swapped` | Exports took 5 minutes and imports took 30 minutes, each in its own sentence. The rewrite exchanges those figures. |
| `unit-changed` | “50 ms” becomes “50 seconds”, or “$2 million” becomes “$2 billion”. Equivalent spellings such as “50 milliseconds” stay quiet. |
| `limit-changed` | “At most 10” becomes “10”, “less than 10” or “at least 10”. “Up to 10” keeps the same bound. |
| `condition-dropped` | “If you renew, access continues” becomes “Access continues”. Moving the condition to the end is fine. |
| `condition-reversed` | “Access expires if the grant ends” becomes “Unless the grant ends, access expires”. |
| `attribution-changed` | “According to Acme, demand fell” becomes “Orbit reported that demand fell”. |
| `endorsement-added` | The rewrite keeps every original sentence and adds a new statement such as “Customers loved it.” |
| `commitment-added` | The rewrite adds a first-person promise: “We will refund anyone who is unhappy”, “We guarantee it will work”. |
| `history-added` | The rewrite adds first-person experience: “I spent ten years building tools like this”, “Last year a customer called me in tears”. |
| `modal-changed` | “Customers can write to support” becomes “Customers will write to support”. |
| `progress-changed` | “We are testing it” becomes “We tested it”, or “We plan to ship it” becomes “We shipped it”. |

Apart from `commitment-added` and `history-added`, described below, these
checks require matching wording around the change. The numeric checks
expect one digit figure per sentence and recognize a limited set of units
and bounds. They cannot verify conversions. The condition checks recognize
“if”, “only if”, “unless”, “provided that” and “as long as”. Reversal requires
a switch to or from “unless”. Attribution covers a single capitalized name
and a few reporting verbs. Endorsements require a familiar group and verb
such as “users praised”. Other new claims or omissions can pass silently.

## Added promises and personal history

`commitment-added` and `history-added` work in a reworded draft too. A
sentence counts as new when no source sentence, or pair of neighbours, holds
half its content words, so contractions, split or merged sentences and
reordering stay silent.

`commitment-added` looks for “I” or “we” followed by “promise”, “guarantee”,
“pledge” or “vow”, or by “will” or “going to” and an action. An explicit
promise needs a source sentence that already promises the same thing: “We
will ship in March” becoming “We guarantee we will ship in March” warns. A
plain “we will” stays silent when it is hedged, when it steers the reader
(“we'll cover three options”), when it uses “be” or “hear” (“we will not be
billed”, “we'll hear back Tuesday”), or when a source plan of any wording
disappeared, since the new sentence may be its paraphrase.

`history-added` looks for “I” with a past-tense verb, or “me” or “my” with a
past date (“last year”, “two years ago”), in a rewrite of a source that never
says “I”, “me” or “my”. If the source already has a narrator, only a dated
claim (“I spent ten years”) warns, and only when the source mentions no
dates. The same dated check covers “we” and “us”.

`modal-changed` and `progress-changed` compare whole sentences: they warn only
when the sentence is otherwise word for word the same.

Text inside quotation marks and questions are skipped by the first two.

Known gaps: a promise with another subject (“Acme will refund you”, “Refunds
are guaranteed”), an offer built on “be” (“We will be available all
day”, “We will be refunding everyone”), a plain “we will”
that reverses a refusal kept elsewhere in the source, a promise that takes the place of a dropped plan or promise, a promise
that reuses words from one part of the source, an undated story added to a
first-person draft, any added history in a first-person draft that mentions
dates, and “can” → “will” or a finished plan in a sentence that was also
reworded.

Known false alarms: the check compares words, not meaning, so a plain “we
will” that restates the source in different words can still warn. One example
is an offer drawn from an instruction (“contact support for assistance” →
“contact support and we'll help”). Read the warning as a prompt to compare the
two sentences.

Evidence: across 104 distinct source and rewrite pairs extracted from
`evals/rewrite`, these four codes fire once, correctly, on a case written to
turn “I can send” into “I will send”. None fires on the reviewer-approved
outputs asserted in `detector/validate.test.js`. Those are mostly short technical and
editorial texts, so expect more warnings on marketing copy and support mail.

## Polarity and certainty

The following four checks align each original sentence with the rewritten
sentence that shares most of its content words, plus that sentence's
neighbours. They stay silent when a claim was deleted entirely.

| Code | Fires when |
|---|---|
| `negation-flipped` | The matched sentence has the same set of content-word stems, and no negation covers the negated words: "The patch does not fix the leak" → "The patch fixes the leak". |
| `negation-dropped` | The same loss in a reworded sentence. Antonyms ("not free" → "costs money", "don't forget" → "remember") can be correct. |
| `hedge-dropped` | A sentence lost every hedge: "may reduce latency" → "reduces latency". |
| `approximation-dropped` | A figure lost its qualifier: "about 40" became "40". A changed digit figure is left to `number-missing`; a changed spelled-out one ("about forty" → "fifty") is not reported. |

These are also warnings. Word sets can't tell a flip from an equivalent bound
or instruction reliably enough to block: "Do not run the installer before
closing all applications" → "Run the installer after closing all
applications" keeps the meaning and still warns. Review each one against the
source.

Polarity is compared per clause. A negation's scope is the content words
after it in its clause; it counts as kept only when a matched clause with a
negation, or a negative equivalent the source sentence didn't have, holds
half of that scope. A scope word the source sentence also uses outside the
scope doesn't count as evidence. An unrelated "cannot" in another clause
usually doesn't hide a flip, but two predicates joined by a bare "and" share
one clause.

These stay silent:

- removing a redundant stacked hedge ("might possibly perhaps" → "might"), since
  only the loss of every hedge counts;
- a contrast frame's dismissed half ("It's not X, it's Y" → "It's Y", "isn't
  just X", "not X but Y"), since the negated words are gone with it;
- bounds restated without a negation: "no more than $50" → "at most $50",
  "may not carry more than 5 days" → "may carry up to 5 days", "not less than
  10" → "at least 10", "no more than $50" → "has a cost limit of $50", "no
  later than 17:00" → "by 17:00", "no later than 5 a.m." → "at 5 a.m. or
  earlier". The rewrite must bound the same figure in the same direction:
  "does not process more than 10" → "processes at least 10" warns, as does
  keeping "more than" without the negation. The bound must also sit in the
  negation's own clause, so a cap on another clause with the same figure
  ("the daytime rate is at the most $100, but the overnight rate is higher
  than $100") doesn't hide the reversal. Idioms such as "if not" and "no
  doubt" also stay silent;
- contractions, curly apostrophes, merged or split sentences, and reordered
  sentences that kept their wording;
- negative or hedged equivalents in the rewrite: "excludes", "failed to",
  "unavailable", "without", "0", "losing", "seems", "typically", "on the order
  of", "20 kg or so", or a condition the source didn't already have;
- `can`, `could`, `may`, `should` and `would` after "you", and modal-led
  requests ("You can run X" → "Run X", "Could you send it?" → "Please send
  it"); "you might" still counts;
- `can`, `would` and `should` in a sentence with no number;
- "May" the month, and topical "about" ("questions about 5G").

Known gaps: the checks miss an added negation, a double negative collapsed to
one ("won't submit without an account" → "submits without an account"), two
predicates in one clause ("does not record audio and cannot store video"), a
hedge kept only in an adjacent sentence that repeats the claim, a modal on a
different predicate, a qualifier kept on another copy of the same figure, a
sentence reworded past half its content words, a sentence-final abbreviation
("in the U.S."), a sentence moved to another section, and a sentence repeated
more than 64 times. They still warn on some correct edits: antonym recasts
("Don't forget" → "Remember", "not in service" → "out of service"),
permission "may" restated ("is allowed to"), and topical "about" after a
verb ("the briefing was about 4 closures").

Evidence: none of the four codes fires on the 275 source and rewrite pairs in
`evals/rewrite`. They include 91 outputs a blind review judged free of
preservation failures (121 judgments) and the 32 follow-up outputs, all
asserted in `detector/validate.test.js`. Stripping the negations or hedges
from the outputs that kept them fires on 35 of 37 and 16 of 16 pairs. A
reviewer's adversarial set warned on more of its meaning-preserving pairs
than that, so treat each warning as a prompt to check, not a finding.

A pass does not verify meaning; check facts and claims separately.
See the [validator API](../detector/README.md#validateoriginal-rewritten-options--result)
for result fields, availability states, and the unchanged default gate.
