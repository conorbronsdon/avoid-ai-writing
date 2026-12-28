"""Build, send and collect one machine-text batch. Never imports or runs the detector.

  python run.py plan                       write prompts.jsonl from tasks/ and templates.json
  python run.py pilot  <store> <key-var>   a few reserve tasks per model, sent one by one
  python run.py submit <store> <key-var> <arm>   send one arm of plan.json as Message Batches
  python run.py collect <store> <key-var>  fetch finished batches into the ledger
  python run.py cost   <store>             tokens and dollars by model

<store> is a folder outside this repository. Raw responses stay there.
"""
import contextlib, hashlib, json, os, pathlib, random, re, sys, time
from concurrent.futures import ThreadPoolExecutor

HERE = pathlib.Path(__file__).parent
REGISTERS = ["blog", "docs", "investor-update", "linkedin", "readme", "release-notes"]
SEED = "aaw-machine-2026-12-claude"
SIZE = 1500  # requests per batch
INDEX = ("task", "register", "n", "template", "pilot", "source", "prompt_sha256")  # the fields that are published
MAX_TOKENS = 16000  # one ceiling for every register and model
PILOT = 2  # the last tasks of each register are used only for the pilot
# Standard price per million tokens (input, output), read from the pricing page on 2026-12-28.
PRICE = {"claude-fable-5-2": (8, 40), "claude-opus-5-6": (4, 20), "claude-opus-5-5": (4, 20),
         "claude-sonnet-5-6": (2, 10), "claude-sonnet-5-5": (2, 10), "claude-haiku-5-5": (0.1, 0.5),
         "claude-opus-4-8": (5, 25), "claude-sonnet-4-6": (3, 15)}


def sha(s):
    return hashlib.sha256(s if isinstance(s, bytes) else s.encode("utf-8")).hexdigest()


def now():
    return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())


def client(var, retries=0):
    import anthropic
    import winreg

    def env(name):
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, "Environment") as k:
            return winreg.QueryValueEx(k, name)[0]
    headers = {"anthropic-workspace-id": env("ANTHROPIC_WORKSPACE_ID")} if var == "ANTHROPIC_API_KEY" else {}
    return anthropic.Anthropic(api_key=env(var), default_headers=headers, max_retries=retries, timeout=580)


def fill(template, fields):
    # One pass, so braces inside a field are never read as slots.
    return re.sub(r"\{(\w+)\}", lambda m: fields[m.group(1)], template)


def plan():
    templates = json.loads((HERE / "templates.json").read_text("utf-8"))["templates"]
    rows = []
    for reg in REGISTERS:
        tasks = json.loads((HERE / "tasks" / f"{reg}.json").read_text("utf-8"))["tasks"]
        ids = sorted(templates[reg])
        for start in range(0, len(tasks), len(ids)):
            order = ids[:]
            random.Random(f"{SEED}|{reg}|{start}").shuffle(order)
            for t, tid in zip(tasks[start:start + len(ids)], order):
                prompt = fill(templates[reg][tid], t["fields"])
                rows.append({"task": f"{reg}-{t['n']:03d}", "register": reg, "n": t["n"], "template": f"{reg}-{tid}",
                             "pilot": t["n"] >= len(tasks) - PILOT, "source": t["url"], "prompt_sha256": sha(prompt), "prompt": prompt})
    (HERE / "prompts.jsonl").write_text("".join(json.dumps(r, ensure_ascii=False) + "\n" for r in rows), "utf-8", newline="\n")
    # The repository gets sources and hashes only; prompts quote other people's text.
    index = [{k: r[k] for k in INDEX} for r in rows]
    (HERE / "prompts-index.json").write_text("[\n" + ",\n".join(json.dumps(r) for r in index) + "\n]\n", "utf-8", newline="\n")
    print(len(rows), "prompts", sha((HERE / "prompts.jsonl").read_bytes()))


def prompts():
    raw = (HERE / "prompts.jsonl").read_bytes()
    want = json.loads((HERE / "plan.json").read_text("utf-8"))["prompts_sha256"]
    if sha(raw) != want:
        sys.exit("prompts.jsonl does not match prompts_sha256 in plan.json")
    return [json.loads(x) for x in raw.decode("utf-8").splitlines()]


def lines(f):
    return [json.loads(x) for x in f.read_text("utf-8").splitlines()] if f.exists() else []


def append(f, row):
    with open(f, "a", encoding="utf-8", newline="\n") as h:
        h.write(json.dumps(row, ensure_ascii=False) + "\n")
        h.flush()
        os.fsync(h.fileno())


def params(model, prompt):
    # API defaults: no system prompt, tools, thinking, effort or sampling settings.
    return {"model": model, "max_tokens": MAX_TOKENS, "messages": [{"role": "user", "content": prompt}]}


def outcome(msg):
    return {"end_turn": "output", "refusal": "refusal", "max_tokens": "truncated"}.get(msg["stop_reason"], msg["stop_reason"])


def record(store, name, cid, model, msg, extra):
    text = "".join(b["text"] for b in msg["content"] if b["type"] == "text")
    row = {"id": cid, "requested_model": model, "returned_model": msg["model"], "response_id": msg["id"], "stop_reason": msg["stop_reason"],
           "outcome": outcome(msg), "output_sha256": sha(text), "received_at": now(),
           "usage": {"input": msg["usage"]["input_tokens"], "output": msg["usage"]["output_tokens"]}, **extra}
    with open(store / f"{name}.jsonl", "a", encoding="utf-8", newline="\n") as f:
        f.write(json.dumps({**row, "text": text, "raw": msg}, ensure_ascii=False) + "\n")
    return row


def pilot(store, var):
    with locked(store, "pilot"):
        send_pilot(store, var)


def send_pilot(store, var):
    c = client(var)
    if (store / "pilot.jsonl").exists() or (store / "pilot-sending.json").exists():
        sys.exit("the pilot was already sent; a request is never sent twice")
    jobs = [(m, p) for p in prompts() if p["pilot"] for m in PRICE]
    append(store / "pilot-sending.json", {"at": now(), "jobs": [[m, p["task"]] for m, p in jobs]})  # written before anything is sent

    def one(job):
        m, p = job
        try:
            msg = c.messages.create(**params(m, p["prompt"])).model_dump(mode="json")
        except Exception as e:
            append(store / "pilot.jsonl", {"id": f"{p['task']}|{m}|pilot", "requested_model": m, "outcome": "errored", "detail": f"{type(e).__name__}: {str(e)[:500]}",
                                           "at": now(), "task": p["task"], "register": p["register"], "batch_price": False})
            return f"{m} {p['task']} errored {type(e).__name__}"
        r = record(store, "pilot", f"{p['task']}|{m}|pilot", m, msg, {"task": p["task"], "register": p["register"], "batch_price": False})
        return f"{m} {p['task']} {r['outcome']} {r['usage']['output']}"
    with ThreadPoolExecutor(16) as ex:
        for line in ex.map(one, jobs):
            print(line, flush=True)


@contextlib.contextmanager
def locked(store, name):
    lock = store / f"{name}.lock"
    try:
        lock.touch(exist_ok=False)
    except FileExistsError:
        sys.exit(f"another {name} is running, or one stopped early; if none is running, delete {lock}")
    try:
        yield
    finally:
        lock.unlink()


def drop_partial_line(f):
    """A write cut short leaves a last line with no newline. Drop it so that result is fetched again."""
    if f.exists() and f.stat().st_size:
        with open(f, "rb+") as h:
            h.seek(-1, os.SEEK_END)
            if h.read(1) != b"\n":
                h.seek(0)
                h.truncate(h.read().rfind(b"\n") + 1)


def submit(store, var, arm_name):
    with locked(store, "submit"):
        send(store, var, arm_name)


def send(store, var, arm_name):
    arm = json.loads((HERE / "plan.json").read_text("utf-8"))["arms"][arm_name]
    log = store / "submitted.jsonl"
    reqs = [(p, m, d) for p in prompts() if not p["pilot"] and p["n"] < arm["tasks_per_register"] for m in arm["models"] for d in arm["draws"]]
    random.Random(f"{SEED}|{arm_name}").shuffle(reqs)  # models and registers interleaved
    c = client(var)  # no automatic retries: a lost reply could mean the batch exists
    for i in range(0, len(reqs), SIZE):
        part = reqs[i:i + SIZE]
        name = f"{arm_name}-{i // SIZE}"
        mine = [x for x in lines(log) if x["part"] == name]
        if any(x["event"] == "created" for x in mine):
            continue
        if any(x["event"] == "sending" for x in mine) and not any(x["event"] == "rejected" for x in mine[-1:]):
            sys.exit(f"{name} was sent but no batch ID was saved. Find it with batches.list() and add a 'created' line; do not resend")
        ids = {f"{arm_name}-{i + j:05d}": {"task": p["task"], "register": p["register"], "template": p["template"], "model": m, "draw": d,
                                           "prompt_sha256": p["prompt_sha256"]} for j, (p, m, d) in enumerate(part)}
        append(log, {"event": "sending", "part": name, "arm": arm_name, "key": var, "at": now(), "ids": ids})
        try:
            b = c.messages.batches.create(requests=[{"custom_id": cid, "params": params(m, p["prompt"])} for cid, (p, m, d) in zip(ids, part)])
        except Exception as e:
            if getattr(e, "status_code", None) in (400, 401, 403, 404, 413, 422, 429):  # refused outright, so nothing was created
                append(log, {"event": "rejected", "part": name, "at": now(), "error": str(e)[:500]})
            raise
        append(log, {"event": "created", "part": name, "batch": b.id, "at": now()})
        print(name, b.id, len(part), flush=True)


def collect(store, var):
    with locked(store, "collect"):
        drop_partial_line(store / "ledger.jsonl")
        fetch(store, var)


def fetch(store, var):
    seen = {r["id"] for r in lines(store / "ledger.jsonl")}
    c = client(var, retries=4)  # reading is safe to retry
    log = lines(store / "submitted.jsonl")
    sent = {x["part"]: x for x in log if x["event"] == "sending"}
    for made in (x for x in log if x["event"] == "created"):
        s = {**sent[made["part"]], "batch": made["batch"]}
        if s["key"] != var or set(s["ids"]) <= seen:
            continue
        b = c.messages.batches.retrieve(s["batch"])
        print(s["arm"], s["batch"], b.processing_status, b.request_counts.model_dump())
        if b.processing_status != "ended":
            continue
        for r in c.messages.batches.results(s["batch"]):
            if r.custom_id in seen:
                continue
            meta = {**s["ids"][r.custom_id], "arm": s["arm"], "batch": s["batch"], "batch_price": True}
            if r.result.type == "succeeded":
                record(store, "ledger", r.custom_id, meta.pop("model"), r.result.message.model_dump(mode="json"), meta)
            else:
                with open(store / "ledger.jsonl", "a", encoding="utf-8", newline="\n") as f:
                    f.write(json.dumps({"id": r.custom_id, "requested_model": meta.pop("model"), "outcome": r.result.type, "detail": r.result.model_dump(mode="json"), **meta}) + "\n")
            seen.add(r.custom_id)


def cost(store):
    total = 0
    for name in ("pilot", "ledger"):
        f = store / f"{name}.jsonl"
        agg = {}
        for x in f.read_text("utf-8").splitlines() if f.exists() else []:
            r = json.loads(x)
            a = agg.setdefault(r["requested_model"], [0, 0, 0, 0.0, {}])
            a[4][r["outcome"]] = a[4].get(r["outcome"], 0) + 1
            if "usage" in r:
                i, o = PRICE[r["requested_model"]]
                usd = (r["usage"]["input"] * i + r["usage"]["output"] * o) / 1e6 * (0.5 if r["batch_price"] else 1)
                a[0] += 1; a[1] += r["usage"]["input"]; a[2] += r["usage"]["output"]; a[3] += usd; total += usd
        for m, (n, i, o, usd, out) in sorted(agg.items()):
            print(f"{name:7} {m:20} n={n} in/doc={i / max(n, 1):.0f} out/doc={o / max(n, 1):.0f} ${usd:.2f} {out}")
    print(f"total ${total:.2f}")


if __name__ == "__main__":
    cmd, *a = sys.argv[1:]
    if a:
        a[0] = pathlib.Path(a[0]).resolve()
        if HERE.parents[2] in (a[0], *a[0].parents):
            sys.exit("the store must be outside this repository: it holds raw responses")
        a[0].mkdir(parents=True, exist_ok=True)
    {"plan": plan, "pilot": pilot, "submit": submit, "collect": collect, "cost": cost}[cmd](*a)
