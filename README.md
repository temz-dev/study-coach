# Study Coach

Paste your lecture notes → get a study plan. Built for the
[Zyrelyx Global AI Hackathon](https://zyrelyx-global-ai-hackathon.devpost.com/)
($15,000, winner-takes-all).

Study Coach is an AI study agent: it splits your notes into topics, builds a
study plan with time estimates, writes quizzes **from your notes**, marks your
answers, explains mistakes, and tracks mastery per topic with spaced review.

> **Day 3 status (Thu 3 Dec 2026):** the Grader, Scheduler and flashcards
> are done and verified. Every quiz answer is marked instantly with a
> plain-words explanation citing the source sentence; each topic card
> shows a mastery bar and next-review date; the review queue follows
> the 1–3–7–14 day spaced-repetition rules and is saved in localStorage;
> the plan exports as `.md`; and every topic has flip flashcards built
> from the same notes. Short answers are graded by keyword overlap, with
> a Gemini check for borderline answers when a key is connected.

## The 2-minute demo loop

1. Paste notes (or tap **Try sample notes** / **Try demand & supply notes**) → the Planner splits them into topics.
2. A study plan appears: topics in order, estimated minutes each, today's queue.
3. **Start quiz** → 5 questions on the topic, mixed types (MCQ, true/false, short answer). Every question shows "From your notes: …" with the exact source sentence and a Template/Gemini badge. Answer → the Grader marks instantly and explains each answer in plain words, citing the source.
4. Mastery bars update; the Scheduler queues weak topics for review tomorrow (1–3–7–14 day gaps), saved in your browser.
5. **Flashcards** tab: flip cards generated from the same notes, each with its source sentence.
6. **Export plan (.md)** downloads the plan with mastery and review dates.

## The four agents

| Agent | In → Out | How |
|---|---|---|
| **Planner** ✅ Day 1 | Raw notes → topics + plan | Headings become topic titles; sentence segmentation + keyword frequency for boundaries. Every topic traces to a passage in the notes. |
| **Quizzer** ✅ Day 2 | One topic → 5 questions | Template engine (generic rules: definition, change, consequence, why, cause, convert, where-from, cloze, true/false) with distractors drawn only from the notes; Gemini `gemini-3.5-flash` with a strict "only use these passages" prompt when a key is connected. Every question carries its source sentence and an engine label (Template / Gemini). |
| **Grader** ✅ Day 3 | Answers → marks + explanations | MCQ / true-false graded exactly; short answers by keyword overlap + a Gemini check for borderline answers when available. |
| **Scheduler** ✅ Day 3 | Attempt history → review queue | Wrong or <60% → tomorrow; 60–85% → 3 days; >85% → 7 days, then 14. Mastery % = weighted recent score. Stored in `localStorage`; plan exports as `.md`. |

## The guardrail: nothing invented

Every topic, key point and (from Day 2) quiz question is extracted from the
notes the user pasted. Topics must trace to a passage in the notes; questions
carry `source` — the exact note sentence they came from, shown under the
question. If Gemini is slow or down, the template quizzer keeps the demo
working and the UI says so.

## Run it

No build step, no backend, no dependencies. Any static host works
(GitHub Pages, Netlify, or just open the file).

```bash
# Serve locally
python3 -m http.server 8000
# then open http://localhost:8000
```

Or open `index.html` directly in a browser.

## Project structure

```
index.html   — page structure: notes intake, Gemini card, plan output, quiz, "coming next" panel
styles.css   — all styling; vanilla CSS, no frameworks, mobile-friendly
app.js       — Planner + Quizzer (template + Gemini) + Grader + Scheduler + flashcards + rendering + intake wiring
README.md    — this file
LICENCE      — MIT
screenshots/ — day1-*.png, day2-*.png, day3-*.png (desktop + mobile, verified by eye)
```

## How the Planner works

1. **Headings delimit topics.** A line is a heading if it starts with `#`,
   a number (`1. …`), or is ALL-CAPS. A leading `Topic 1 —` prefix is
   stripped for display. Text before the first heading belongs to it.
2. **No headings?** Fallback segmentation: sentences are grouped by keyword
   frequency — a new topic starts when the next sentence shares none of the
   current topic's top terms. Fallback titles are plain `Topic 1`, `Topic 2`
   — an honest label, never an invented subject.
3. **Per topic:** summary = the opening sentence; key points = the topic's
   own sentences, ranked by key-term hits; key terms = the most frequent
   content words; study minutes ≈ words ÷ 25, clamped to 2–45 minutes.
4. **Sentence splitting is built for real notes:** abbreviations and decimals
   ("Fig. 1", "Dr. Smith", "3.14", "e.g.") never split a sentence, and
   punctuation-only paste yields no topics instead of a bogus plan.
   Keyword extraction is Unicode-aware, so notes in other languages
   (e.g. French) work too. A repeated heading ("Introduction" twice) is
   shown as "Introduction (2)" so the plan stays unambiguous.
4. **Order** is document order — notes are normally written prerequisites-first.

## How the Quizzer works (Day 2)

1. **Template engine first, always available.** Generic rules turn any
   topic's sentences into questions — never hard-coded to the samples:
   - *Definition* — "X is Y" → "What is X?" (passive voice, reasons and
     superlatives are rejected: "Oxygen is released…" and "…is fastest
     at…" are facts, not definitions; neither is a conditional clause).
   - *Change* — "X falls as Y rises" → "What happens to X as Y rises?"
     with fixed options (It rises / It falls / It stays the same /
     It becomes zero).
   - *Consequence* — "When A, B, so C" → "When A, why does C?".
   - *Why / cause / convert / where-from* — "X because Y", "A causes B",
     "X converts A into B", "absorbs Y from Z" (pronouns resolved to the
     topic's agent noun, e.g. "the plant").
   - *Cloze* — the most distinctive content word is blanked (lowest
     topic frequency, rightmost on ties, never the first word).
   - *True/false* — a sentence as-is (True), or with a key term swapped
     for a distractor from another topic (False).
2. **Distractors come only from the notes** — other topics' key terms and
   definition phrases. Option order is shuffled with a seeded RNG, so a
   quiz is stable on retake but not in answer order.
3. **5 questions per topic**, type pattern MCQ, MCQ, true/false, short,
   MCQ, with fallbacks so short topics still fill all five slots.
   Rebuilding the plan clears any running quiz.
4. **Gemini (optional).** Paste a key into "Connect Gemini" — the key is
   tested with a one-word call first and lives only in the browser
   (memory + `sessionStorage`, never the repo). Questions come from
   `gemini-3.5-flash` (temperature 0.2, strict "only use these passages,
   JSON only" prompt) and are validated before use: type, 4 options
   including the answer for MCQ, and the source must match a topic
   sentence verbatim — anything invalid is dropped and filled from the
   template. On a Gemini error or bad JSON, the engine retries once, then
   falls back to the template and says so in the UI.
5. **Verification.** The pre-written 5-question sets from the Day 2 prep
   are reproduced by the template engine: photosynthesis Topic 1 covers
   4 of 5 (answer, source) pairs, demand & supply Topic 1 covers 5 of 5
   (the one miss: the Glucose question loses its slot to the topic's
   definition question). Exact stem wording differs — answers and
   sources are what must match.

## How the Grader works (Day 3)

1. **MCQ and true/false are graded exactly** — the picked option must equal the answer.
2. **Short answers are graded by keyword overlap.** The answer is right when it names the key words of the expected answer, however it is worded: a light stemmer treats "rises", "rising" and "rise" as the same word, so a correctly reworded answer passes. At least 60% of the expected answer's content words must be named; 20% or fewer is wrong.
3. **Borderline short answers (20–60%) go to Gemini when a key is connected** — "does this answer match the expected answer in meaning?" with the source sentence in the prompt. One retry, then the keyword verdict. Without a key, a near-miss (half the key words) is marked right.
4. **Every mark comes with a 1–2 sentence explanation** grounded in the question's source sentence from the notes — wrong answers always show the correct answer and the source. The quiz ends with a per-topic score ("4 of 5 correct — 80%") and a "What to review" list of the misses.

## How the Scheduler + flashcards work (Day 3)

1. **Each finished quiz records an attempt** (score, date) per topic, keyed by topic title, in `localStorage` (`study-coach-progress-v1`) — progress survives a reload and a plan rebuild of the same notes.
2. **Mastery % is the weighted recent score** — each older attempt counts half as much as the one after it. Topic cards show the bar (green ≥85%, amber 60–85%, red <60%) and the next-review date.
3. **Review queue follows the 1–3–7–14 rules:** under 60% → tomorrow; 60–85% → in 3 days; over 85% → in 7 days, then 14 on the next strong attempt. "Review today" lists what's due; the rest shows its date.
4. **Export plan (.md)** downloads the plan with mastery, review dates and every topic's key points.
5. **Flashcards** come from the same template questions as the quiz: the question on the front, the answer on the back, each card carrying its source sentence. Click (or Enter/Space) to flip; Previous/Next steps through the deck.

## Privacy

Your notes never leave your browser (no network calls at all) unless you
connect Gemini. From Day 2, Gemini calls happen only if you paste a key at
runtime into the "Connect Gemini" field; the key is stored only in your
browser and is never committed to this repo. A bad key shows a connection
error and the quiz keeps working on the template engine.

## Licence

MIT — see [LICENCE](LICENCE).
