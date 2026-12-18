#!/usr/bin/env python3
"""
Extract real AQA questions and mark schemes from a question paper PDF and its mark scheme PDF
into a JSON review file for POST /api/admin/past-questions. Nothing extracted here is served to
students until a person approves it, because text extraction loses fractions, symbols and diagrams.

usage: extract_questions.py QP.pdf MS.pdf --board AQA --subject Maths --paper "8300/1H" --series "June 2023" \
         --qp-url URL --ms-url URL > review.json
"""
import argparse, json, re, subprocess, sys

def text(pdf):
    return subprocess.run(["pdftotext", "-layout", pdf, "-"], capture_output=True, text=True, check=True).stdout

NOISE = re.compile(r"(Do not write|outside the|box|Turn over|IB/M/|\*\d\d\*|Answer\s*$|^\s*\d{1,2}\s*$|There are no questions printed|Copyright|Question\s+Mark|TOTAL|For Examiner)", re.I)
START = re.compile(r"^\s{0,3}(\d{1,2})\s+(?:\(([a-z])\)\s+)?(\S.*)$")

def split_questions(qp):
    """Return {number: [(part, text)]}, using the line that starts each numbered question."""
    lines = qp.split("\n")
    qs, cur = {}, None
    expect = 1
    for ln in lines:
        m = START.match(ln)
        lone = re.match(r"^\s{0,3}(\d{1,2})\s*$", ln)
        if not m and lone and int(lone.group(1)) == expect:
            m = re.match(r"(\d+)()()", lone.group(1)) and type("M", (), {"group": lambda self, i, _n=lone.group(1): [None, _n, None, ""][i]})()
        if m and int(m.group(1)) in (expect, expect - 1) and not ln.strip().startswith("Turn"):
            n = int(m.group(1))
            if n == expect: expect += 1
            cur = n
            qs.setdefault(cur, []).append(m.group(3) if not m.group(2) else f"({m.group(2)}) {m.group(3)}")
            continue
        if cur is not None:
            if NOISE.search(ln): continue
            s = ln.strip()
            if s: qs[cur].append(s)
    return {n: re.sub(r"\s+\n", "\n", "\n".join(NOISE.sub("", x) for x in v)).strip() for n, v in qs.items()}

def split_ms(ms):
    blocks = re.split(r"\n\s*Q\s+Answer\s+Mark\s+Comments\s*\n", ms)[1:]
    out = {}
    for b in blocks:
        m = re.search(r"(?m)^\s*(\d{1,2})\s*(?:\(([a-z])\))?\s*(?=\s|$)", b) or re.search(r"(?m)^\s*(\d{1,2})\s*\(([a-z])\)", b)
        if not m: continue
        out.setdefault(int(m.group(1)), []).append(re.sub(r"[ \t]+", " ", re.sub(r"\n\s*MARK SCHEME.*", "", b)).strip())
    return {n: "\n\n".join(v) for n, v in out.items()}

FIGURE = re.compile(r"diagram|figure|graph|sketch|shown|table|venn|grid|axes|number line|not drawn accurately|\bcircle\b|triangle|trapezium|map", re.I)

def flags(q):
    f = []
    if FIGURE.search(q): f.append("needs_figure")
    if re.search(r"[^\x00-\x7F×÷−–π°²³√]", q) or len(q) < 25: f.append("garbled_or_short")
    if re.search(r"\b(x|n)\s*$", q): f.append("check_symbols")
    return f

def main():
    a = argparse.ArgumentParser()
    a.add_argument("qp"); a.add_argument("ms")
    for k in ("board", "subject", "paper", "series", "qp-url", "ms-url"): a.add_argument(f"--{k}", required=True)
    a = a.parse_args()
    qs, ms = split_questions(text(a.qp)), split_ms(text(a.ms))
    rows = []
    for n, q in sorted(qs.items()):
        marks = [int(x) for x in re.findall(r"\[(\d+) marks?\]", q)]
        rows.append({
            "board": a.board, "subject": a.subject, "paper": a.paper, "series": a.series,
            "source": f"{a.board} {a.paper}, {a.series}, Q{n}", "questionNumber": n,
            "paperUrl": getattr(a, "qp_url"), "markSchemeUrl": getattr(a, "ms_url"),
            "questionText": q, "marks": sum(marks) or None, "markScheme": ms.get(n, ""),
            "flags": flags(q) + ([] if ms.get(n) else ["no_mark_scheme"]),
        })
    json.dump(rows, sys.stdout, indent=1, ensure_ascii=False)

main()
