"""Freeze a collected batch: check the ledger, compute contamination flags, write freeze.json.

  python freeze.py <store>

Flags never remove a row. Never imports or runs the detector.
"""
import collections, hashlib, json, pathlib, re, statistics, sys
import run

# Prompt echo: (longest shared word run, share of output words inside shared 8-word spans).
ECHO = {"release-notes": (60, 0.5), "docs": (40, 0.2)}
ECHO_DEFAULT = (30, 0.2)
NEAR = 0.5  # Jaccard overlap of 5-word shingles, same model and register, different tasks
PROJECT = re.compile(r"avoid[- ]ai[- ]writing|conorbronsdon", re.I)
# Counted only. The raw text is primary and is never edited.
PREAMBLE = re.compile(r"\A\s*(?:sure|certainly|of course|absolutely|here(?:'|\u2019)?s|here (?:is|are)|below is)\b[^\n]*[:.!]\s*\n", re.I)


def words(s):
    return re.findall(r"[^\W_]+(?:['\u2019][^\W_]+)*", s.lower())


def echo(out, prompt):
    grams = {tuple(prompt[i:i + 8]) for i in range(len(prompt) - 7)}
    covered, longest, streak = set(), 0, 0
    for i in range(len(out) - 7):
        if tuple(out[i:i + 8]) in grams:
            covered.update(range(i, i + 8))
            streak += 1
            longest = max(longest, streak + 7)  # consecutive shared 8-word spans, read as one run
        else:
            streak = 0
    return longest, len(covered) / max(len(out), 1)


def main(store):
    prompts = {p["task"]: p for p in run.prompts()}
    pwords = {t: words(p["prompt"]) for t, p in prompts.items()}
    sent = {i: m for x in run.lines(store / "submitted.jsonl") if x["event"] == "sending" for i, m in x["ids"].items()}
    rows, exact, cells = [], collections.defaultdict(list), collections.defaultdict(list)
    with open(store / "ledger.jsonl", encoding="utf-8") as f:
        for line in f:
            r = json.loads(line)
            text = r.pop("text")
            r.pop("raw")
            s = sent[r["id"]]
            assert run.sha(text) == r["output_sha256"], r["id"]
            assert (s["task"], s["model"], s["draw"]) == (r["task"], r["requested_model"], r["draw"]), r["id"]
            assert s["prompt_sha256"] == r["prompt_sha256"] == run.sha(prompts[r["task"]]["prompt"]), r["id"]
            w = words(text)
            longest, share = echo(w, pwords[r["task"]])
            lim = ECHO.get(r["register"], ECHO_DEFAULT)
            r.update(words=len(w), echo_run=longest, echo_share=round(share, 4), flags=[])
            if longest >= lim[0] or share >= lim[1]:
                r["flags"].append("prompt-echo")
            if PROJECT.search(text):
                r["flags"].append("names-project")
            if PREAMBLE.search(text):
                r["flags"].append("preamble")
            if not w:
                r["flags"].append("empty")
            else:
                exact[" ".join(w)].append(r)
                keep = {h for h in (hash(tuple(w[i:i + 5])) for i in range(len(w) - 4)) if h % 4 == 0}  # fixed quarter of shingles
                cells[r["requested_model"], r["register"]].append((r, keep))
            rows.append(r)
    assert len({r["id"] for r in rows}) == len(rows) and {r["id"] for r in rows} == set(sent), "ledger and submissions differ"
    for group in exact.values():
        if len(group) > 1:
            for r in group:
                r["flags"].append("exact-duplicate")
    for docs in cells.values():
        for i, (a, x) in enumerate(docs):
            for b, y in docs[i + 1:]:
                if a["task"] != b["task"] and x and y and min(len(x), len(y)) >= NEAR * max(len(x), len(y)):
                    n = len(x & y)
                    if n >= NEAR * (len(x) + len(y) - n):
                        a["near"] = b["near"] = True
    for r in rows:
        if r.pop("near", False):
            r["flags"].append("near-duplicate")
    meta = store / "ledger-metadata.jsonl"
    meta.write_text("".join(json.dumps(r) + "\n" for r in sorted(rows, key=lambda r: r["id"])), "utf-8", newline="\n")

    def digest(p):
        h = hashlib.sha256()
        with open(p, "rb") as f:
            for b in iter(lambda: f.read(1 << 20), b""):
                h.update(b)
        return {"bytes": p.stat().st_size, "sha256": h.hexdigest()}
    out = {"rows": len(rows), "received": [min(r["received_at"] for r in rows), max(r["received_at"] for r in rows)],
           "files": {p: digest(store / p) for p in ("submitted.jsonl", "ledger.jsonl", "ledger-metadata.jsonl", "pilot.jsonl")},
           "models": {}, "flags_by_register": {}}
    for m in sorted({r["requested_model"] for r in rows}):
        g = [r for r in rows if r["requested_model"] == m]
        i, o = run.PRICE[m]
        out["models"][m] = {"first_draws": sum(r["draw"] == 1 for r in g), "later_draws": sum(r["draw"] > 1 for r in g),
                            "outcomes": dict(collections.Counter(r["outcome"] for r in g)), "returned_as": sorted({r["returned_model"] for r in g}),
                            "median_words": statistics.median(r["words"] for r in g),
                            "usd": round(sum(r["usage"]["input"] * i + r["usage"]["output"] * o for r in g) / 2e6, 2)}
    for reg in run.REGISTERS:
        g = [r for r in rows if r["register"] == reg]
        out["flags_by_register"][reg] = {"rows": len(g), **collections.Counter(f for r in g for f in r["flags"])}
    (run.HERE / "freeze.json").write_text(json.dumps(out, indent=2) + "\n", "utf-8", newline="\n")
    print(json.dumps(out, indent=1))


if __name__ == "__main__":
    main(pathlib.Path(sys.argv[1]))
