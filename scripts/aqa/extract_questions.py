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

# Numbering like "0 1 . 5" in AQA science papers (question 1, part 5) and "01.5" in their mark schemes.
DOT_Q = re.compile(r"^\s{0,3}0?\s?(\d)\s*\.\s*(\d)\s{2,}(\S.*)$")
DOT_M = re.compile(r"^\s{1,8}(0\d)\.(\d)\s")
SPEC = re.compile(r"\b\d\.\d{1,2}\.\d{1,2}\.\d{1,2}\b")

def split_dotted_questions(qp):
    """{ '01.5': text } from lines such as '0 1 . 5   Why did the student ...'. Continues until the next label."""
    out, cur = {}, None
    for ln in qp.split("\n"):
        m = re.match(r"^\s{0,3}0\s?(\d)\s*\.\s*(\d)\s+(\S.*)$", ln)
        if m:
            cur = f"0{m.group(1)}.{m.group(2)}"; out[cur] = [m.group(3)]; continue
        if re.match(r"^\s{0,3}0\s?\d\s{2,}\S", ln): cur = None; continue  # question stem: kept out of parts
        if cur and not NOISE.search(ln) and ln.strip(): out[cur].append(ln.strip())
    return {k: "\n".join(v).strip() for k, v in out.items()}

def split_dotted_ms(ms):
    out, cur = {}, None
    for ln in ms.split("\n"):
        m = DOT_M.match(ln)
        if m: cur = f"{m.group(1)}.{m.group(2)}"; out.setdefault(cur, [])
        if cur and ln.strip() and not re.match(r"^\s*(Question\s+Answers|AO /|Spec\. Ref\.)", ln): out[cur].append(re.sub(r"[ \t]+", " ", ln.strip()))
    return {k: "\n".join(v).strip() for k, v in out.items()}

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
    qtext, mtext = text(a.qp), text(a.ms)
    if re.search(r"(?m)^\s{0,3}0\s?\d\s*\.\s*\d\s+\S", qtext):  # science-style 01.5 numbering
        dq, dm = split_dotted_questions(qtext), split_dotted_ms(mtext)
        rows = []
        for k, q in sorted(dq.items()):
            marks = [int(x) for x in re.findall(r"\[(\d+) marks?\]", q)]
            refs = sorted(set(SPEC.findall(dm.get(k, ""))))
            rows.append({
                "board": a.board, "subject": a.subject, "paper": a.paper, "series": a.series,
                "source": f"{a.board} {a.paper}, {a.series}, Q{k}", "questionNumber": k,
                "paperUrl": getattr(a, "qp_url"), "markSchemeUrl": getattr(a, "ms_url"),
                "questionText": q, "marks": sum(marks) or None, "markScheme": dm.get(k, ""),
                "topicCode": refs[0] if refs else None, "specRefs": refs,
                "flags": flags(q) + ([] if dm.get(k) else ["no_mark_scheme"]),
            })
        json.dump(rows, sys.stdout, indent=1, ensure_ascii=False)
        return
    qs, ms = split_questions(qtext), split_ms(mtext)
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
