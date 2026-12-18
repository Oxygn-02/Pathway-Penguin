# Where Pathway Penguin's questions come from

## Update: real questions first (hybrid)

Questions now come from two places, in this order:

1. **A real past-paper question and its mark scheme** (`past_questions`). Each one shows a "Real exam question: AQA 8300/1H, June 2023, Q16" badge linking to the paper. The AQA mark scheme is what the answer checker marks against. A student never sees the same real question twice, and ties go to the least-used question so a class is spread over the bank.
2. **An AI-written question modelled on real exemplars** (below), only when no unseen real question fits the topic. This is the fallback, so topics never run out.

**Matching and the sense check.** The extractor matches each question to its mark scheme by number: `1(a)` style for maths, and `01.5` style (question 1, part 5) for AQA science, where it also reads the specification reference from the mark scheme as the topic code. Before any student sees a question, `POST /api/admin/past-questions/check` has Claude moderate it: is the text complete (no missing diagram or garbled symbols), does the mark scheme answer this question, do the marks agree, and is the answer correct. Anything unclear fails. Only a pass is approved, and students are only ever served rows that are approved with a passing check.

How real questions get in: `scripts/aqa/extract_questions.py` reads an AQA question paper and mark scheme PDF and writes a review file. Text extraction loses fractions, symbols and diagrams, so it flags doubtful questions and **nothing is served until Claude's check passes** (a person can still reject any row with `PATCH /api/admin/past-questions/:id`; the queue, including failure reasons, is `GET /api/admin/past-questions`). Questions that need a figure are never served. Rows start with `licence: unconfirmed` until AQA's terms are confirmed.

---

**Short answer for the school:** every question is a new question written by AI, modelled on real past-paper questions from the student's own exam board. We record which past-paper questions each one was modelled on, we check it is not a copy, and nothing is marked as checked until a person has approved it.

## The pipeline

1. **Exemplar bank** (`question_exemplars`). Real past-paper questions, each recorded with board, subject, topic, and the exact source (for example "AQA 8300/1H, June 2023, Q16"), marks, and a description of the question in our own words. Added through `POST /api/admin/exemplars`. Maths is pre-loaded from the questions already cited in `docs/marking/aqa-gcse-maths.md`.
2. **Grounding.** When a student's quiz needs a question, the server looks up up to three exemplars for the same board, subject and topic and adds them to the AI's instructions ("write a NEW question of the same type, difficulty and marks; new numbers and scenarios; do not reproduce a real question"). The server does this, not the browser, so a student cannot change it.
3. **Provenance** (`generated_questions`). Each question the AI writes is saved with: which exemplars it was based on, whether any were found (`grounded`), the model, the prompt version, and its review status.
4. **Copy check.** The question is compared with its exemplars. If 30% or more of its five-word runs appear in an exemplar, or its marks are impossible, it is `rejected`.
5. **Human review.** Everything else is `unreviewed`. Nothing is auto-approved. `GET /api/admin/question-sources` (admin password) shows exemplar coverage and how many generated questions are grounded, unreviewed, approved or rejected, per subject.
6. **Students' own uploads.** If a student uploads past papers or notes as sources, questions are built from those instead, and show a "From: source" badge.

## Copyright

Exemplars hold our description of a question, not the board's wording, unless the `licence` column says `permission` or `open`. This is a design choice to lower risk, not legal advice. Before launch, someone should confirm AQA's terms for use of its papers by a school service, ideally in writing. The Dive game's starter questions are written by us and are not exam-board text.

## What is not done yet

- Only GCSE Maths is pre-loaded, and its exemplars say what a question tests and its marks, not yet what it asks. Other subjects need exemplars imported (the citations are in `docs/marking/`).
- Questions already generated before this change have no provenance record.
- There is no review screen yet: review is by the admin endpoint and the database.
- A student "report this question" button is not built.
- Not yet run against a live Postgres; unit tests and typecheck pass.
