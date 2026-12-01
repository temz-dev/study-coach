'use strict';

/* ============================================================================
   Study Coach Agent — Day 1: notes intake + Planner.
   ----------------------------------------------------------------------------
   What this file does today:
     - Takes raw lecture notes (paste, sample button, or .txt/.md upload).
     - Planner: splits the notes into topics and builds a study plan.
   What it does NOT do yet (Day 2–3, see the stubs at the bottom):
     - Quizzer, Grader, Scheduler, flashcards. No Gemini calls today and
       no API key anywhere in this repo.
   Guardrail (the whole product depends on it): every topic, key point and
   summary below is extracted from the notes the user pasted. Nothing is
   invented — a topic only exists if its sentences are in the notes.
   ========================================================================== */

/* ---------------------------------------------------------------------------
   Sample notes — embedded verbatim from
   ~/workspace/zyrelyx-prep/sample-notes-photosynthesis.md (demo content).
   One tap on "Try sample notes" loads exactly this text.
   ------------------------------------------------------------------------- */
const SAMPLE_NOTES = `### Topic 1 — What Photosynthesis Is

Photosynthesis is the process by which green plants make their own food using sunlight.
The plant takes in carbon dioxide from the air through tiny pores called stomata.
It absorbs water from the soil through its roots.
Using light energy, the plant converts carbon dioxide and water into glucose and oxygen.
Glucose is the plant's food, and it stores energy the plant uses to grow.
Oxygen is released into the air as a waste product of the process.
The overall word equation is: carbon dioxide + water → glucose + oxygen, using light energy.

### Topic 2 — Chlorophyll and the Chloroplast

Photosynthesis takes place inside chloroplasts, which are found in the cells of green leaves.
Chlorophyll is the green pigment inside chloroplasts that traps light energy from the sun.
Chlorophyll absorbs mostly red and blue light, and reflects green light.
That reflected green light is why leaves look green to our eyes.
A leaf has a large surface area so it can catch as much sunlight as possible.

### Topic 3 — The Light-Dependent Reactions

The light-dependent reactions happen in the thylakoid membranes inside the chloroplast.
Light energy splits water molecules into hydrogen ions, electrons, and oxygen.
The oxygen from the split water is released into the air.
The energy from light is stored as ATP, the cell's short-term energy currency.

### Topic 4 — The Calvin Cycle and Factors Affecting the Rate

The Calvin cycle happens in the stroma, the fluid around the thylakoids.
It uses carbon dioxide from the air and the ATP from the light-dependent reactions to build glucose.
The rate of photosynthesis increases as light intensity increases, up to a point where it levels off.
Photosynthesis is fastest at a warm temperature of about 25 degrees Celsius.
If carbon dioxide is scarce, the rate of photosynthesis slows down.`;

/* ---------------------------------------------------------------------------
   Constants
   ------------------------------------------------------------------------- */
const WORDS_PER_MINUTE = 25;      // study pace: read + think, per topic
const MIN_MINUTES_PER_TOPIC = 2;  // even a short topic deserves a real slot
const MAX_MINUTES_PER_TOPIC = 45; // sanity cap for very long pastes
const MAX_KEY_POINTS_SHOWN = 8;   // UI cap; the full list stays in the data
const MAX_KEY_TERMS = 5;

/* Common words that carry no topic meaning — excluded from keyword counts.
 *  English set first, then the most common French ones: without them a French
 *  note's key terms fill up with "les", "des", "une". */
const STOPWORDS = new Set(
  ('a an the and or but if then else when while of to in on for with by at from as ' +
   'is are was were be been being am it its it\'s this that these those there here ' +
   'i you he she we they him her us them my your his our their me do does did don ' +
   'can could will would should may might must have has had not no yes so very just ' +
   'about into over under up down out off more most other some any all each also than ' +
   'too only own same such what which who whom how why where because through during ' +
   'before after above below between both few per via using use used ' +
   'le la les de des du un une et est dans pour que qui sur pas plus avec ce il ils ' +
   'nous vous au aux en à y ce cet cette ces son sa ses leur leurs comme tout tous ' +
   'être avoir faire dire aller voir savoir venir falloir pouvoir vouloir').split(' ')
);

/* ============================================================================
   Planner — notes text → topics → study plan
   ========================================================================== */

/** Split text into sentences. Handles prose paragraphs and one-sentence-per-line
 *  notes. A trailing fragment with no terminal punctuation (e.g. an equation
 *  line) is kept as a sentence rather than dropped.
 *
 *  Two things the naive regex gets wrong in real lecture notes, both fixed here:
 *  - Abbreviations and decimals ("Fig. 1", "Dr. Smith", "3.14", "U.S.") must
 *    not split a sentence. Their periods are shielded with a placeholder
 *    before splitting and restored afterwards. Risky ones ("No.", "etc.")
 *    are shielded only where they cannot end a sentence, so "The answer is
 *    no. Next topic." still splits correctly.
 *  - Characters the matcher skips (e.g. leading "...") used to corrupt the
 *    trailing-fragment math and invent phantom sentences ("re."). The end of
 *    the last match is now tracked by index, and a match only counts as a
 *    sentence if it contains at least one letter or digit — so pasting
 *    punctuation-only garbage ("!!! ??? ...") yields no sentences at all. */
function splitSentences(text) {
  const PLACEHOLDER = '\u0001';
  const shielded = text
    // Decimals: 3.14, 25.5
    .replace(/(\d)\.(\d)/g, `$1${PLACEHOLDER}$2`)
    // Abbreviations that never end a sentence: e.g. / i.e. / U.S. / Ph.D.
    .replace(/\b(e\.g|i\.e|U\.S|U\.K|Ph\.D|M\.Sc|B\.Sc)\./gi,
      (m) => m.replace(/\./g, PLACEHOLDER))
    // Titles and figure refs: only when a name or number follows ("Dr. Smith",
    // "Fig. 1") — a bare "Dr." at a sentence end still splits.
    .replace(/\b(Dr|Mr|Mrs|Ms|Prof|Fig|St)\.(?=\s*[A-Z0-9])/g,
      (m) => m.replace(/\./g, PLACEHOLDER))
    // "No." before a number; "etc." / "al." only mid-sentence — shield when
    // a lowercase word or a comma follows, never before a capital (which
    // starts a new sentence). Note the lookahead must consume the space
    // first: (?=\s*[^A-Z]) would match the space itself and shield wrongly.
    .replace(/\bNo\.(?=\s*\d)/g, (m) => m.replace(/\./g, PLACEHOLDER))
    .replace(/\b(etc|vs|cf|al)\.(?=\s+[^A-Z]|,)/g,
      (m) => m.replace(/\./g, PLACEHOLDER));
  const flat = shielded.replace(/\s+/g, ' ').trim();
  if (!flat) return [];
  const hasContent = /[\p{L}\p{N}]/u;
  const sentences = [];
  const pattern = /[^.!?]+[.!?]+["'”)\]]*/g;
  let lastEnd = 0;
  for (const match of flat.matchAll(pattern)) {
    const sentence = match[0].trim();
    if (hasContent.test(sentence)) {
      sentences.push(sentence.replaceAll(PLACEHOLDER, '.'));
    }
    lastEnd = match.index + match[0].length;
  }
  // Anything left over after the last terminal punctuation is a final fragment.
  const rest = flat.slice(lastEnd).trim();
  if (rest && hasContent.test(rest)) {
    sentences.push(rest.replaceAll(PLACEHOLDER, '.'));
  }
  return sentences;
}

/** Content words of a text: lowercased, punctuation stripped, stopwords out.
 *  Used for keyword frequency, which drives key terms and topic boundaries.
 *  Unicode-aware (\p{L} keeps accented letters) so notes in other languages
 *  — e.g. French "lumière" — survive as whole words instead of fragments. */
function contentWords(text) {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]/gu, ' ')
    .split(/\s+/)
    .filter((word) => word.length > 2 && !STOPWORDS.has(word));
}

/** Count how often each content word appears. Returns a Map word → count. */
function wordFrequencies(words) {
  const freq = new Map();
  for (const word of words) freq.set(word, (freq.get(word) || 0) + 1);
  return freq;
}

/** Top N terms by frequency (ties broken alphabetically, so output is stable). */
function topTerms(freq, limit) {
  return [...freq.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, limit)
    .map(([word]) => word);
}

/** Turn a heading line into a clean display title.
 *  Strips a leading "Topic 1 —" / "Topic 1:" / "Part 2." prefix, strips
 *  trailing punctuation ("Mitochondria." → "Mitochondria"), and
 *  title-cases ALL-CAPS headings for display. */
function cleanHeadingTitle(raw) {
  let title = raw.trim().replace(/\s+/g, ' ');
  title = title.replace(/^topic\s*\d+\s*[-–—:.]\s*/i, '');
  title = title.replace(/^part\s*\d+\s*[-–—:.]\s*/i, '');
  title = title.replace(/[.!?:;]+$/, '');
  if (/[A-Z]/.test(title) && title === title.toUpperCase()) {
    title = toTitleCase(title);
  }
  return title;
}

/** Title-case a heading, keeping short connectors lowercase mid-title. */
function toTitleCase(text) {
  const keepLower = new Set(['and', 'or', 'the', 'of', 'a', 'an', 'to', 'in', 'on', 'for']);
  return text
    .toLowerCase()
    .split(' ')
    .map((word, i) =>
      (i > 0 && keepLower.has(word) ? word : word.charAt(0).toUpperCase() + word.slice(1)))
    .join(' ');
}

/** If a line is a heading, return its cleaned title; otherwise null.
 *  Heading forms (per spec): Markdown (# Title), numbered (1. Title),
 *  or ALL-CAPS lines. A line ending in . ! or ? is prose, not a heading.
 *  A heading that cleans down to nothing (e.g. "### -") is not a heading. */
function detectHeading(line) {
  const trimmed = line.trim();
  if (!trimmed) return null;

  const markdown = trimmed.match(/^#{1,6}\s+(.+)$/);
  if (markdown) {
    const title = cleanHeadingTitle(markdown[1]);
    return title.length >= 2 && /[\p{L}\p{N}]/u.test(title) ? title : null;
  }

  const numbered = trimmed.match(/^\d{1,2}[.\)]\s+(.+)$/);
  if (numbered && numbered[1].length > 2) {
    const title = cleanHeadingTitle(numbered[1]);
    return title.length >= 2 && /[\p{L}\p{N}]/u.test(title) ? title : null;
  }

  const isAllCaps = /^[^a-z]{4,80}$/.test(trimmed) &&
    /[A-Z]{2}/.test(trimmed) && !/[.!?:;]$/.test(trimmed);
  if (isAllCaps) {
    const title = cleanHeadingTitle(trimmed);
    return title.length >= 2 && /[\p{L}\p{N}]/u.test(title) ? title : null;
  }

  return null;
}

/** Build one topic object from a title and its passage text.
 *  Summary = the first sentence (in notes, a section opens with its
 *  definition). Key points = the section's own sentences, ranked by how
 *  strongly they use the topic's key terms. Minutes scale with length. */
function makeTopic(title, passage) {
  const sentences = splitSentences(passage);
  const words = passage.split(/\s+/).filter(Boolean);
  const freq = wordFrequencies(contentWords(passage));
  const keyTerms = topTerms(freq, MAX_KEY_TERMS);
  const termSet = new Set(keyTerms);

  // Rank sentences by key-term hits so the strongest points come first.
  const scored = sentences.map((sentence) => ({
    sentence,
    score: contentWords(sentence).filter((w) => termSet.has(w)).length,
  }));
  scored.sort((a, b) => b.score - a.score);
  const keyPoints = scored.map((item) => item.sentence);

  const minutes = Math.min(
    MAX_MINUTES_PER_TOPIC,
    Math.max(MIN_MINUTES_PER_TOPIC, Math.round(words.length / WORDS_PER_MINUTE))
  );

  return {
    title,
    summary: sentences[0] || '',
    keyPoints,
    keyTerms,
    minutes,
    wordCount: words.length,
    sentenceCount: sentences.length,
  };
}

/** Fallback segmentation for notes with no headings at all: sentence
 *  segmentation + keyword frequency. A new topic starts when the next
 *  sentence shares no key terms with the current topic (and the current
 *  topic already has at least 3 sentences). Titles are plain "Topic N" —
 *  an honest fallback label, never an invented subject. */
function segmentByKeywords(rawText) {
  const sentences = splitSentences(rawText);
  if (sentences.length === 0) return [];
  if (sentences.length <= 3) return [makeTopic('Topic 1', rawText)];

  const groups = [];
  let current = [sentences[0]];

  // A topic's identity is its top terms; a sentence belongs to the topic
  // while it shares at least one of them.
  const topicTerms = (group) =>
    new Set(topTerms(wordFrequencies(contentWords(group.join(' '))), 8));

  let processed = 1; // sentences already placed (sentences[0] is in `current`)
  for (const sentence of sentences.slice(1)) {
    const sentenceTerms = contentWords(sentence);
    const overlaps = sentenceTerms.some((word) => topicTerms(current).has(word));
    const remaining = sentences.length - processed; // incl. this sentence
    if (!overlaps && current.length >= 3 && remaining >= 2) {
      groups.push(current);
      current = [sentence];
    } else {
      current.push(sentence);
    }
    processed += 1;
  }
  groups.push(current);

  return groups.map((group, i) =>
    makeTopic(`Topic ${i + 1}`, group.join(' ')));
}

/** Parse raw notes into topics.
 *  Headings delimit topics; text before the first heading belongs to it.
 *  With no headings, keyword-frequency segmentation is the fallback. */
function parseNotes(rawText) {
  const lines = rawText.split(/\r?\n/);
  const blocks = []; // { title, textLines }
  const preamble = [];
  let current = null;

  for (const line of lines) {
    const heading = detectHeading(line);
    if (heading) {
      if (current) blocks.push(current);
      current = { title: heading, textLines: [] };
    } else if (current) {
      current.textLines.push(line);
    } else {
      preamble.push(line);
    }
  }
  if (current) blocks.push(current);

  if (blocks.length === 0) return segmentByKeywords(rawText);

  if (preamble.join(' ').trim()) {
    blocks[0].textLines = preamble.concat(blocks[0].textLines);
  }

  // Notes sometimes repeat a heading ("Introduction" twice). Two identical
  // cards in the plan would be confusing, so later repeats get a number.
  // The first occurrence keeps its plain title.
  const seenTitles = new Map();
  const topics = blocks
    .map((block) => makeTopic(block.title, block.textLines.join('\n')))
    .filter((topic) => topic.sentenceCount > 0)
    .map((topic) => {
      const key = topic.title.toLowerCase();
      const count = (seenTitles.get(key) || 0) + 1;
      seenTitles.set(key, count);
      return count > 1 ? { ...topic, title: `${topic.title} (${count})` } : topic;
    });
  return topics;
}

/** Assemble the study plan: topics in document order (prerequisites first
 *  is how notes are normally written), minutes each, and the total. */
function buildPlan(rawText) {
  const topics = parseNotes(rawText);
  const totalMinutes = topics.reduce((sum, topic) => sum + topic.minutes, 0);
  return {
    topics: topics.map((topic, i) => ({ ...topic, order: i + 1 })),
    topicCount: topics.length,
    totalMinutes,
  };
}

/* ============================================================================
   Rendering — builds DOM nodes (textContent only: user notes are never
   injected as HTML, so pasted content cannot break the page).
   ========================================================================== */

/** Show the plan section's empty state (also the first thing the user sees). */
function showEmptyPlan(message) {
  const planSection = document.getElementById('plan');
  planSection.innerHTML = '';
  planSection.append(el('p', 'empty-plan', message));
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function renderTopicCard(topic) {
  const card = el('article', 'topic-card');

  const head = el('div', 'topic-head');
  // Number lives inside the <h3> so it never wraps away from the title.
  const titleEl = el('h3', null);
  titleEl.append(el('span', 'topic-number', `${topic.order}. `));
  titleEl.append(document.createTextNode(topic.title));
  head.append(titleEl, el('span', 'minutes-badge', `≈ ${topic.minutes} min`));
  card.append(head);

  card.append(el('p', 'topic-summary', topic.summary));

  card.append(el('h4', null, 'Key points'));
  const list = el('ul', 'key-points');
  const shown = topic.keyPoints.slice(0, MAX_KEY_POINTS_SHOWN);
  for (const point of shown) list.append(el('li', null, point));
  card.append(list);
  if (topic.keyPoints.length > shown.length) {
    card.append(el('p', 'more-points',
      `…and ${topic.keyPoints.length - shown.length} more sentence(s) in this topic.`));
  }

  if (topic.keyTerms.length) {
    card.append(el('h4', null, 'Key terms'));
    const terms = el('ul', 'key-terms');
    for (const term of topic.keyTerms) terms.append(el('li', null, term));
    card.append(terms);
  }

  return card;
}

function renderPlan(plan, planSection) {
  planSection.innerHTML = '';

  const summary = el('div', 'plan-summary');
  summary.append(
    el('h2', null, 'Your study plan'),
    el('span', 'plan-stats',
      `${plan.topicCount} topic${plan.topicCount === 1 ? '' : 's'} · ≈ ${plan.totalMinutes} minutes total`)
  );
  planSection.append(summary);

  // Today's queue: the plan itself, in order, with minutes each.
  const queue = el('div', 'queue');
  queue.append(el('h3', null, "Today's queue"));
  queue.append(el('p', 'queue-note',
    'Work through these in order today — each topic builds on the one before it.'));
  const queueList = el('ol', null);
  for (const topic of plan.topics) {
    const item = el('li', null, `${topic.title} `);
    item.append(el('span', 'minutes', `— ≈ ${topic.minutes} min`));
    queueList.append(item);
  }
  queue.append(queueList);
  planSection.append(queue);

  for (const topic of plan.topics) {
    planSection.append(renderTopicCard(topic));
  }

  planSection.append(el('p', 'trace-note',
    'Every key point above is a sentence from your notes — nothing invented. ' +
    'Work through the queue in order; each topic builds on the one before it.'));
}

/* ============================================================================
   Intake wiring
   ========================================================================== */

function setStatus(message, kind) {
  const status = document.getElementById('intake-status');
  status.textContent = message;
  status.className = `status ${kind || ''}`.trim();
}

function updateWordCount(textarea) {
  const count = textarea.value.split(/\s+/).filter(Boolean).length;
  document.getElementById('word-count').textContent =
    `${count} word${count === 1 ? '' : 's'}`;
}

/** Build and render a plan from the textarea. Returns true on success. */
function buildPlanFromInput() {
  const textarea = document.getElementById('notes-input');
  const text = textarea.value.trim();
  if (!text) {
    setStatus('Paste or upload some notes first — or tap “Try sample notes”.', 'error');
    showEmptyPlan('Your study plan will appear here — paste your notes above and tap “Build my study plan”, or try the sample notes.');
    return false;
  }
  const plan = buildPlan(text);
  if (plan.topicCount === 0) {
    // Clear any previous plan: leaving it visible next to an error would
    // show a plan for notes the user just replaced.
    showEmptyPlan('No topics found — paste some notes with at least one full sentence.');
    setStatus('Couldn’t find any sentences in these notes. Try pasting a paragraph or two.', 'error');
    return false;
  }
  renderPlan(plan, document.getElementById('plan'));
  setStatus(
    `Plan ready: ${plan.topicCount} topic${plan.topicCount === 1 ? '' : 's'}, ` +
    `≈ ${plan.totalMinutes} minutes.`, 'ok');
  return true;
}

function loadSampleNotes() {
  const textarea = document.getElementById('notes-input');
  textarea.value = SAMPLE_NOTES;
  updateWordCount(textarea);
  buildPlanFromInput();
  document.getElementById('plan').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function loadFileAsNotes(file) {
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    const textarea = document.getElementById('notes-input');
    textarea.value = String(reader.result || '');
    updateWordCount(textarea);
    if (buildPlanFromInput()) {
      setStatus(`Loaded “${file.name}” — plan ready.`, 'ok');
    }
  };
  reader.onerror = () => {
    setStatus(`Couldn’t read “${file.name}”. Try a plain .txt or .md file.`, 'error');
  };
  reader.readAsText(file);
}

document.addEventListener('DOMContentLoaded', () => {
  const textarea = document.getElementById('notes-input');
  textarea.addEventListener('input', () => updateWordCount(textarea));

  document.getElementById('build-plan-btn')
    .addEventListener('click', buildPlanFromInput);
  document.getElementById('sample-notes-btn')
    .addEventListener('click', loadSampleNotes);
  document.getElementById('clear-btn')
    .addEventListener('click', () => {
      textarea.value = '';
      updateWordCount(textarea);
      showEmptyPlan('Your study plan will appear here — paste your notes above and tap “Build my study plan”, or try the sample notes.');
      setStatus('', '');
      textarea.focus();
    });
  document.getElementById('file-input')
    .addEventListener('change', (event) => {
      loadFileAsNotes(event.target.files[0]);
      event.target.value = ''; // allow re-uploading the same file
    });
});

/* ============================================================================
   Extension points — Day 2–3 (stubs only; no fake functionality today)
   ----------------------------------------------------------------------------
   Day 2 — Quizzer:    startQuiz(topic) → 5 questions per topic, each with
                        `source` = the exact note sentence it came from.
                        Template engine first, then Gemini (gemini-3.5-flash)
                        with a runtime-pasted key; UI labels the engine.
   Day 3 — Grader:     gradeAnswer(question, userAnswer) → correct/wrong +
                        a 1–2 sentence explanation grounded in the source.
   Day 3 — Scheduler:  recordAttempt(topicId, score) → review queue with
                        1–3–7–14 day gaps; mastery % per topic; localStorage.
   Day 3 — Flashcards: buildFlashcards(topic) → flip cards from the notes.
   ========================================================================== */
