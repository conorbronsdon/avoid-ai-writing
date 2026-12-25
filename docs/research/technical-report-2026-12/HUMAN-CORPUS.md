# Human corpus: what is there, what is missing

Counted on December 21, 2026 from `corpus/manifest.json` (blob `9cfcdd87`) and
the cached HC3 and RAID samples. Target: two registers with at least 100
documents each, by many authors.

## Today

"Documents" are whole texts. HC3 and RAID rows use the register labels their
import scripts assign.

| Register | Named sources | HC3 / RAID rows | What they are | 100 multi-author documents? |
|---|---:|---:|---|---|
| `academic` | 3 books, 602 PERSUADE essays | 60 / 10 | US school essays, grades 6–12; the 60 HC3 rows are medical answers | **Yes, as student essays.** Not research writing |
| `conversational` | 3 mailing-list posts | 120 / 10 | 60 ELI5 answers, 60 WikiQA answers, 10 Reddit posts | **By label only.** WikiQA answers are Wikipedia sentences. Without them: 73 |
| `blog` | 26 posts, 25 by the maintainer | 60 / 0 | The 60 HC3 rows are finance answers, not blog posts | No. Two authors |
| `docs` | 6 RFCs | 60 / 0 | The 60 HC3 rows are Wikipedia computer-science text | No. Six without them |
| `essay-literary` | 4 books | 0 / 20 | Books and poems | No |
| `technical-blog` | 1 (1861) | 0 / 0 | Faraday's lectures | No |
| `social`, `email` | 0 | 0 / 0 | | No |

So one register is met and a second is not. Issue #85 was last scoped before the
PERSUADE import and does not count it. Two limits apply to the register that
passes:

- PERSUADE has essay IDs but no writer IDs in the fields used here, so "602
  authors" is an assumption.
- It is test writing by teenagers, and names are masked.

HC3 and RAID rows also have no author IDs. Many short answers are unusable as
documents: the median `open_qa` answer is 72 words.

## The HAP-E human half

HAP-E would add 8,290 human documents of about 500 words in six registers, from
1,099 to 1,721 each. Its
[card](https://huggingface.co/datasets/browndw/human-ai-parallel-corpus) names
the sources only in outline: Elsevier open-access articles, U.S. online news,
Project Gutenberg, podcast transcripts, 681,288 blogger.com posts, and scripts.
It gives no author, date or publication per document. The blog count equals the
size of the [Blog Authorship Corpus](https://u.cs.biu.ac.il/~koppel/BlogCorpus.htm)
(19,320 bloggers, gathered August 2004), whose page allows non-commercial
research only, while the HAP-E card says MIT.

It can report human alert rates by register, but not across a known number of
authors. It does not meet the repository's provenance rule until its creators
share an ID map.

## Candidates

Nothing here has been downloaded. Items marked † were read by a research agent
and not checked again.

| Source | Register | Licence | Dates | Authors | Size |
|---|---|---|---|---|---|
| [RFCs](https://www.rfc-editor.org/rfc-index.xml), IETF stream, 2010–2022, one named author, not an editor | `docs` | [FAQ](https://www.rfc-editor.org/faq/): free to reproduce and translate, unmodified | Month and year in the index | 578 RFCs, 284 authors. Informational only: 158 RFCs, 111 authors | About 3 MB for 111 files, estimated from page counts |
| [Stack Exchange dump of 2021-12-06](https://archive.org/details/stackexchange_20211206), Cooking site | `conversational` | CC BY-SA; the item disputes 3.0 against 4.0 | Archived 2021-12-17, so nothing in it is later | User ID on each post; about 66,000 registered users† | `cooking.stackexchange.com.7z`, 70,351,942 bytes |
| [HC3](https://huggingface.co/datasets/Hello-SimpleAI/HC3) ELI5 answers, larger draw | `conversational` | CC BY-SA 4.0, or the source's licence if stricter | Before the January 2023 paper; no date per row | No IDs; 51,336 answers | `reddit_eli5.jsonl`, 55,448,695 bytes |
| Blog Authorship Corpus | `blog` | Non-commercial research only, granted by the compilers | Gathered August 2004; file dated 2006-06-29 | 19,320 | `blogs.zip`, 312,949,121 bytes. Includes authors aged 13–17 |
| Kubernetes blog at `26a9496c` | `technical-blog` | CC BY 4.0† | Date in each file name; commit 2022-10-31† | Byline in the text, not counted | 468 posts, 4.5 MB |
| Kubernetes docs at `26a9496c` | `docs` | CC BY 4.0† | Commit 2022-10-31† | About nine committers per page† | 353 pages, 3.1 MB |
| [Python PEPs](https://peps.python.org/api/peps.json) created before 2023 | `docs` | Public domain or CC0 in PEP 12†; check each file | `created` field | 603 PEPs, 218 first authors | 10.7 MB† |
| Rust blog at `6045a540` | `technical-blog` | MIT / Apache 2.0 | Date in each file name† | Author field, not counted | 392 posts, 2.4 MB† |
| [20 Newsgroups](https://archive.ics.uci.edu/dataset/113/twenty+newsgroups) | `conversational` | CC BY 4.0 on the UCI copy†; the origin page states none† | Files dated 2014; posts not checked† | `From` header† | 16.5 MB† |
| [Write the Docs newsletters](https://github.com/writethedocs/www) | `email` | CC BY-NC-SA 4.0† | 2017–2022† | Few, probably† | 63 issues†, under the target |

Looked at and dropped by the research agent†: MASC (21 blog files), W3C list
archives (no reuse licence found), Python Discourse (no fixed snapshot), OANC
(its technical part is biomedical), Webis TL;DR-17 (Reddit rights unclear).

## Recommendation

Take one informational RFC from each of the 111 solo authors. That fills `docs`,
the one candidate where every author is named, every date is published and the
download is a few megabytes. With PERSUADE it meets the target of two registers.

The weakness is register. RFC prose is formal and full of boilerplate, headers
and ASCII tables, which need stripping before measurement. Stack Exchange is the
better second choice if the report needs informal prose.

`social` and `email` stay empty. No candidate fills them, and a report should say
so instead of generalizing to them.
