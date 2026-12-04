'use strict';

/* ============================================================================
   Study Coach Agent — Day 1: notes intake + Planner. Day 2: Quizzer.
   Day 3: Grader + Scheduler + flashcards.
   ----------------------------------------------------------------------------
   What this file does today:
     - Takes raw lecture notes (paste, sample button, or .txt/.md upload).
     - Planner: splits the notes into topics and builds a study plan.
     - Quizzer: 5 questions per topic, each citing the exact note sentence
       it came from. Template engine by default; Gemini (gemini-3.5-flash)
       when a key is pasted at runtime — the key stays in the browser and
       is never committed to this repo.
     - Grader: marks every quiz answer instantly (MCQ / true-false exactly,
       short answers by keyword overlap + a Gemini check when connected)
       and explains each one in plain words, citing the source sentence.
     - Scheduler: per-topic mastery bars and a spaced-review queue
       (1–3–7–14 days), saved in localStorage; the plan exports as .md.
     - Flashcards: flip cards from the same notes, each with its source.
   Guardrail (the whole product depends on it): every topic, key point and
   quiz question below is extracted from the notes the user pasted. Nothing
   is invented — a topic only exists if its sentences are in the notes, and
   a question only exists if its source sentence is in the notes.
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
   Second sample notes — embedded verbatim from
   ~/workspace/zyrelyx-prep/sample-notes-demand-supply.md (demo content).
   Numbered headings ("1. The Law of Demand") instead of the photosynthesis
   set's '#' headings, so the second sample proves the Planner handles both.
   ------------------------------------------------------------------------- */
const SAMPLE_NOTES_DEMAND_SUPPLY = `### 1. The Law of Demand

Demand is the quantity of a good that buyers are willing and able to buy at a given price.
The law of demand states that, all other things being equal, the quantity demanded falls as the price rises.
A demand curve slopes downward from left to right because higher prices put buyers off.
When the price of a good falls, more buyers can afford it, so the quantity demanded rises.
A change in price causes a movement along the demand curve, not a shift of the whole curve.

### 2. The Law of Supply

Supply is the quantity of a good that sellers are willing and able to sell at a given price.
The law of supply states that, all other things being equal, the quantity supplied rises as the price rises.
A supply curve slopes upward from left to right because higher prices make selling more profitable.
When the price of a good falls, some sellers leave the market, so the quantity supplied falls.
A change in price causes a movement along the supply curve, not a shift of the whole curve.

### 3. Market Equilibrium

Market equilibrium is the price at which the quantity demanded equals the quantity supplied.
At the equilibrium price, there is no shortage and no surplus of the good.
If the price is set above equilibrium, the quantity supplied exceeds the quantity demanded, creating a surplus.
If the price is set below equilibrium, the quantity demanded exceeds the quantity supplied, creating a shortage.
In a free market, prices tend to move back toward equilibrium over time.

### 4. Shifts in Demand and Supply

A shift in demand happens when something other than price changes buyers' behaviour.
A rise in buyers' income increases the demand for most goods, which economists call normal goods.
A fall in the price of a substitute good reduces demand for the original good.
A shift in supply happens when something other than price changes sellers' behaviour.
A rise in the cost of production reduces supply, because sellers earn less at each price.
A new technology that lowers production costs increases supply.`;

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
    .replace(/\b(etc|vs|cf|al|approx)\.(?=\s+[^A-Z]|,)/g,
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
 *  Strips a leading "Topic 1 —" / "Topic 1:" / "Part 2." prefix, a leading
 *  number ("1. The Law of Demand" → "The Law of Demand"), and trailing
 *  punctuation ("Mitochondria." → "Mitochondria"); title-cases ALL-CAPS
 *  headings for display. */
function cleanHeadingTitle(raw) {
  let title = raw.trim().replace(/\s+/g, ' ');
  title = title.replace(/^topic\s*\d+\s*[-–—:.]\s*/i, '');
  title = title.replace(/^part\s*\d+\s*[-–—:.]\s*/i, '');
  title = title.replace(/^\d{1,2}[.\)]\s+/, '');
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
    sentences, // document order — the Quizzer builds questions from these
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
   Quizzer — template engine (offline default) + Gemini (optional)
   ----------------------------------------------------------------------------
   Generates 5 questions per topic from the topic's own sentences. Every
   question keeps its source sentence verbatim, and every question is
   labelled with the engine that wrote it ("Template" or "Gemini").
   The template rules are generic sentence patterns — definition ("X is Y"),
   change ("X falls as Y rises"), consequence ("When A, B, so C"), why
   ("X because Y"), cause ("A causes B"), convert ("X converts A into B"),
   cloze (blank a distinctive word), and true/false (sentence as-is, or
   with a key term swapped for a distractor). Nothing is invented: a
   question only exists if its sentence is in the notes.
   ========================================================================== */

const QUIZ_QUESTIONS_PER_TOPIC = 5;
// The mix every quiz aims for: mostly multiple-choice, one true/false,
// one short answer. Positions are filled from the topic's sentences in
// document order.
const QUIZ_TYPE_PATTERN = ['mcq', 'mcq', 'tf', 'short', 'mcq'];

/** Deterministic shuffle, seeded by a string, so the same topic always
 *  yields the same option order (stable for the demo and for tests). */
function seededRandom(seed) {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return function () {
    h = Math.imul(h ^ (h >>> 15), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    h ^= h >>> 16;
    return (h >>> 0) / 4294967296;
  };
}

function shuffleSeeded(items, seed) {
  const arr = [...items];
  const rand = seededRandom(seed);
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function capitalizeFirst(text) {
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : text;
}

function stripTerminal(text) {
  return text.replace(/[.!?]+$/, '').trim();
}

function makeQuestion(type, question, options, answer, source) {
  return { type, question, options: options || null, answer, source, engine: 'Template' };
}

/* ---- Distractor pools (all drawn from the notes, never invented) ---- */

/** Key terms from every topic except `topic`, plus the topic's own terms.
 *  Deterministic alphabetical order, so option order is stable. */
function distractorPool(topic, allTopics) {
  const pool = new Set();
  for (const other of allTopics) {
    if (other === topic) continue;
    for (const term of other.keyTerms) pool.add(term);
  }
  for (const term of topic.keyTerms) pool.add(term);
  return [...pool].sort();
}

/** "X is Y" definitions from every topic — plausible distractors when the
 *  correct answer is itself a definition phrase. */
function definitionPhrasePool(allTopics) {
  const phrases = new Set();
  for (const topic of allTopics) {
    for (const sentence of topic.sentences) {
      const parts = definitionParts(sentence);
      if (parts) phrases.add(capitalizeFirst(parts.def));
    }
  }
  return [...phrases].sort();
}

/** "…because Y" reasons from every topic — distractors for why-questions. */
function becausePool(allTopics) {
  const clauses = new Set();
  for (const topic of allTopics) {
    for (const sentence of topic.sentences) {
      const m = sentence.match(/\bbecause\s+(.+)$/i);
      if (m) clauses.add(`Because ${stripTerminal(m[1])}`);
    }
  }
  return [...clauses].sort();
}

/** Build a 4-option list: the answer first, then distractors drawn from
 *  the pools in order. Returns fewer than 4 only if the pools run dry. */
function buildOptions(answer, pools) {
  const options = [answer];
  const seen = new Set([answer.toLowerCase()]);
  for (const pool of pools) {
    for (const item of pool) {
      if (options.length >= 4) break;
      if (!seen.has(item.toLowerCase())) {
        seen.add(item.toLowerCase());
        options.push(item);
      }
    }
    if (options.length >= 4) break;
  }
  return options;
}

/* ---- Template rules (each returns a question or null) ---- */

/** Split "X is Y" into subject + definition. Returns null for pronouns
 *  ("It is…") and over-long subjects. The core definition is the clause
 *  before ", and" ("Glucose is the plant's food, and it stores…" → the
 *  plant's food). */
function definitionParts(sentence) {
  const m = sentence.match(/^(The\s+|A\s+|An\s+)?(.+?)\s+is\s+(.+)$/i);
  if (!m) return null;
  const article = m[1] || '';
  const subject = m[2].trim();
  if (/^(it|this|that|these|those|they|he|she|we|there)$/i.test(subject)) return null;
  // A conditional clause is not a definition: "If carbon dioxide is
  // scarce…" must never become "What is If carbon dioxide?"
  if (/^(if|when|because|while|although|though|as|after|before|until|unless|since|so|and|but|then|once|whenever|wherever)\b/i.test(subject)) return null;
  if (subject.split(/\s+/).length > 5) return null;
  let def = stripTerminal(m[3]);
  def = def.split(/,\s+and\s+/)[0].trim();
  if (def.length < 4 || def.length > 140) return null;
  // Not a definition: passive voice ("Oxygen is released…"), a reason
  // ("…is why leaves look green"), or a superlative ("…is fastest at…") —
  // asking "What is X?" with that as the answer makes a poor question.
  if (/^(released|stored|found|located|made|used|called|given|shown|known|considered|described|defined|split|divided|formed|produced|created|held|kept|placed|based|written|drawn|measured|observed|why|because|when|if|how|fastest|slowest|highest|lowest|best|worst|largest|smallest|most|least|greatest)\b/i.test(def)) return null;
  return { subject: article + subject, def };
}

/** "X is Y" → "What is X?" (answer the definition) or, for a short
 *  "the …" definition, "What is Y?" (answer X — e.g. "What is the
 *  plant's food?" → Glucose). */
function definitionQuestion(sentence, topic, allTopics) {
  const parts = definitionParts(sentence);
  if (!parts) return null;
  const { subject, def } = parts;
  const subjectWords = subject.split(/\s+/).length;
  if (/^the\s+/i.test(def) && def.split(/\s+/).length <= 6 && subjectWords <= 2) {
    const options = buildOptions(subject, [distractorPool(topic, allTopics)]);
    if (options.length < 4) return null;
    return makeQuestion('mcq', `What is ${def}?`,
      shuffleSeeded(options, `def:${sentence}`), subject, sentence);
  }
  if (subjectWords > 4) return null;
  const answer = capitalizeFirst(def);
  const options = buildOptions(answer,
    [definitionPhrasePool(allTopics), distractorPool(topic, allTopics)]);
  if (options.length < 4) return null;
  return makeQuestion('mcq', `What is ${subject}?`,
    shuffleSeeded(options, `def:${sentence}`), answer, sentence);
}

/** "X falls/rises as Y rises/falls" → "What happens to X as Y rises?"
 *  Options are the four fixed change outcomes. */
const CHANGE_OPTIONS = ['It rises', 'It falls', 'It stays the same', 'It becomes zero'];

function changeQuestion(sentence) {
  // The clause after the last comma holds the change ("…, the quantity
  // demanded falls as the price rises" — the full sentence's subject would
  // be far too long to ask about).
  const clause = sentence.split(',').pop().trim();
  const m = clause.match(/^(.+?)\s+(falls?|rises?)\s+as\s+(.+?)\s+(falls?|rises?)\.?$/i);
  if (!m) return null;
  const subject = m[1].trim();
  const firstVerb = m[2].toLowerCase();
  const condition = m[3].trim();
  const secondVerb = m[4].toLowerCase();
  if (subject.split(/\s+/).length > 6 || condition.split(/\s+/).length > 5) return null;
  const answer = firstVerb.startsWith('fall') ? 'It falls' : 'It rises';
  return makeQuestion('mcq',
    `What happens to ${subject} as ${condition} ${secondVerb}?`,
    shuffleSeeded(CHANGE_OPTIONS, `change:${sentence}`), answer, sentence);
}

/** "When A, B, so C" → "When A, why does C?" (answer B). */
function consequenceQuestion(sentence, topic, allTopics) {
  const m = sentence.match(/^\s*When\s+(.+?),\s*(.+?),\s*so\s+(.+)$/i);
  if (!m) return null;
  const when = stripTerminal(m[1]).trim();
  const reason = stripTerminal(m[2]).trim();
  let result = stripTerminal(m[3]).trim();
  if (when.split(/\s+/).length > 8 || reason.length < 4 || reason.length > 100) return null;
  // "why does the quantity demanded rises?" is wrong — base form for the verb.
  result = result.replace(/\s+(rises|falls)$/i, (match, verb) => ` ${verb.slice(0, -1)}`);
  const answer = capitalizeFirst(reason);
  const options = buildOptions(answer,
    [definitionPhrasePool(allTopics), distractorPool(topic, allTopics)]);
  if (options.length < 4) return null;
  return makeQuestion('mcq', `When ${when}, why does ${result}?`,
    shuffleSeeded(options, `cons:${sentence}`), answer, sentence);
}

/** "X because Y" → "X — why?" (answer "Because Y"). */
function whyQuestion(sentence, topic, allTopics) {
  const m = sentence.match(/^(.+?)\s+because\s+(.+)$/i);
  if (!m) return null;
  const claim = stripTerminal(m[1]).trim();
  const reason = stripTerminal(m[2]).trim();
  if (claim.split(/\s+/).length > 12 || reason.length < 4) return null;
  const answer = `Because ${reason}`;
  const options = buildOptions(answer,
    [becausePool(allTopics), definitionPhrasePool(allTopics)]);
  if (options.length < 4) return null;
  return makeQuestion('mcq', `${capitalizeFirst(claim)} — why?`,
    shuffleSeeded(options, `why:${sentence}`), answer, sentence);
}

/** "A causes B" → short answer "What does A cause?" (answer B). */
function causeQuestion(sentence) {
  const m = sentence.match(/^(.+?)\s+causes?\s+(.+)$/i);
  if (!m) return null;
  const cause = m[1].trim();
  const effect = stripTerminal(m[2]);
  const effectCore = effect.split(/,\s*(?:not|but)\s+/)[0].trim();
  if (cause.split(/\s+/).length > 6 || effectCore.length < 4 || effectCore.length > 100) return null;
  const causeLower = cause.charAt(0).toLowerCase() + cause.slice(1);
  return makeQuestion('short', `What does ${causeLower} cause?`,
    null, capitalizeFirst(effectCore), sentence);
}

/** "X converts A into B" → "What does X convert into B?" (answer A). */
function convertQuestion(sentence, topic, allTopics) {
  const m = sentence.match(/^(.+?)\s+converts?\s+(.+?)\s+into\s+(.+)$/i);
  if (!m) return null;
  let subject = m[1].trim();
  // Strip a leading participial phrase ("Using light energy, the plant"
  // → "the plant").
  if (subject.includes(',')) subject = subject.split(',').pop().trim();
  const input = stripTerminal(m[2]).trim();
  const output = stripTerminal(m[3]).trim();
  if (subject.split(/\s+/).length > 4 || input.length < 3 || output.length < 3) return null;
  const subjectLower = subject.charAt(0).toLowerCase() + subject.slice(1);
  const answer = capitalizeFirst(input);
  const options = buildOptions(answer,
    [definitionPhrasePool(allTopics), distractorPool(topic, allTopics)]);
  if (options.length < 4) return null;
  return makeQuestion('mcq', `What does ${subjectLower} convert into ${output}?`,
    shuffleSeeded(options, `conv:${sentence}`), answer, sentence);
}

/** "X absorbs/takes in Y from Z" → short answer "Where does X … Y from?"
 *  (answer "From Z"). A pronoun subject ("It absorbs…") is resolved to a
 *  named agent from the topic's vocabulary ("the plant"). */
const AGENT_NOUNS = ['plant', 'leaf', 'cell', 'root', 'market', 'buyer',
  'seller', 'company', 'government', 'child', 'student', 'user'];

function whereFromQuestion(sentence, topic) {
  const m = sentence.match(/^(.+?)\s+(absorbs?|takes in|gets?|draws?|collects?)\s+(.+?)\s+from\s+(.+)$/i);
  if (!m) return null;
  let subject = m[1].trim();
  const verb = m[2].trim();
  const obj = m[3].trim();
  const rest = stripTerminal(m[4]).trim();
  if (obj.split(/\s+/).length > 5 || rest.length < 3) return null;
  if (/^(it|this|that|they|he|she)$/i.test(subject)) {
    const topicText = topic.sentences.join(' ').toLowerCase();
    const agent = AGENT_NOUNS.find((noun) => new RegExp(`\\b${noun}s?\\b`).test(topicText));
    subject = agent ? `the ${agent}` : 'it';
  }
  const subjectLower = subject.charAt(0).toLowerCase() + subject.slice(1);
  // "Where does the plant absorbs…?" is wrong — base form after "does".
  const verbBase = verb.replace(/s(?=\s+in\b|$)/, '');
  return makeQuestion('short', `Where does ${subjectLower} ${verbBase} ${obj} from?`,
    null, `From ${rest}`, sentence);
}

/** The word to blank in a cloze: the sentence's most distinctive content
 *  word — lowest frequency in the topic, rightmost on ties — never the
 *  sentence's first word. */
function blankableTerm(sentence, topicFreq) {
  const words = contentWords(sentence);
  if (words.length < 2) return null;
  const lower = sentence.toLowerCase();
  let best = null;
  for (const word of words) {
    const idx = lower.indexOf(word);
    if (idx <= 0) continue;
    const freq = topicFreq.get(word) || 0;
    if (!best || freq < best.freq || (freq === best.freq && idx > best.index)) {
      best = { word, freq, index: idx };
    }
  }
  return best ? best.word : null;
}

function blankTerm(sentence, term) {
  return sentence.replace(new RegExp(`\\b${escapeRegExp(term)}\\b`, 'i'), '_____');
}

/** Words so generic they make a poor cloze ("a waste _____ of the process"
 *  tests nothing). A cloze on one of these is weak. */
const GENERIC_WORDS = new Set(('product process thing things way ways part parts result results ' +
  'example number amount level rate system group area case point fact idea time place ' +
  'type kind form state value cost price change increase decrease effect cause reason ' +
  'use used using').split(' '));

/** Is this cloze worth asking? Strong when the term is a topic key term,
 *  is introduced by "called", or is a rare, specific word. */
function isStrongCloze(sentence, term, topic) {
  if (topic.keyTerms.includes(term)) return true;
  if (new RegExp(`called\\s+${escapeRegExp(term)}\\b`, 'i').test(sentence)) return true;
  return term.length >= 5 && !GENERIC_WORDS.has(term);
}

/** Cloze as multiple-choice: the sentence with the term blanked out. */
function clozeQuestion(sentence, topic, allTopics, topicFreq) {
  const term = blankableTerm(sentence, topicFreq);
  if (!term) return null;
  const options = buildOptions(term, [distractorPool(topic, allTopics)]);
  if (options.length < 4) return null;
  return makeQuestion('mcq', blankTerm(sentence, term),
    shuffleSeeded(options, `cloze:${sentence}`), term, sentence);
}

/** Cloze as a typed short answer: same blank, no options. */
function shortClozeQuestion(sentence, topicFreq) {
  const term = blankableTerm(sentence, topicFreq);
  if (!term) return null;
  return makeQuestion('short', blankTerm(sentence, term), null, term, sentence);
}

/** True/false: the sentence as-is (True), or with a key term swapped for
 *  a distractor term (False). The source stays the original sentence. */
function tfQuestion(sentence, topic, allTopics, topicFreq, makeFalse) {
  if (!makeFalse) {
    return makeQuestion('tf', sentence, ['True', 'False'], 'True', sentence);
  }
  const term = blankableTerm(sentence, topicFreq);
  if (!term) return null;
  const pool = distractorPool(topic, allTopics);
  const distractor = pool.find((t) => t.toLowerCase() !== term.toLowerCase());
  if (!distractor) return null;
  const falseSentence = sentence.replace(
    new RegExp(`\\b${escapeRegExp(term)}\\b`, 'i'), distractor);
  return makeQuestion('tf', falseSentence, ['True', 'False'], 'False', sentence);
}

/** The single best question for one sentence, by rule strength:
 *  relationship questions first, then a strong cloze, then true/false,
 *  then the typed forms, then the weak fallbacks. */
function bestQuestionForSentence(sentence, topic, allTopics, topicFreq) {
  const def = definitionQuestion(sentence, topic, allTopics);
  if (def) return def;
  const change = changeQuestion(sentence);
  if (change) return change;
  const cons = consequenceQuestion(sentence, topic, allTopics);
  if (cons) return cons;
  const why = whyQuestion(sentence, topic, allTopics);
  if (why) return why;
  const cause = causeQuestion(sentence);
  if (cause) return cause;
  const conv = convertQuestion(sentence, topic, allTopics);
  if (conv) return conv;
  const cloze = clozeQuestion(sentence, topic, allTopics, topicFreq);
  if (cloze) {
    const term = blankableTerm(sentence, topicFreq);
    if (term && isStrongCloze(sentence, term, topic)) return cloze;
  }
  const tf = tfQuestion(sentence, topic, allTopics, topicFreq, false);
  if (tf) return tf;
  const where = whereFromQuestion(sentence, topic);
  if (where) return where;
  const shortCloze = shortClozeQuestion(sentence, topicFreq);
  if (shortCloze) return shortCloze;
  if (cloze) return cloze;
  return tfQuestion(sentence, topic, allTopics, topicFreq, true);
}

/** Generate 5 template questions for a topic.
 *  1. Best question per sentence (document order).
 *  2. Fill the type pattern from that list; a missing true/false comes
 *     from the earliest sentence that can yield one (a "because" sentence
 *     first — its main claim makes the best true/false); a missing short
 *     answer comes from a where-from / cause question, then a typed cloze.
 *  3. Top up from any remaining candidates if the topic is short. */
function generateTemplateQuestions(topic, allTopics) {
  const topicFreq = wordFrequencies(contentWords(topic.sentences.join(' ')));
  const best = topic.sentences
    .map((sentence) => bestQuestionForSentence(sentence, topic, allTopics, topicFreq))
    .filter(Boolean);
  const usedTexts = new Set(); // question texts already picked
  const usedTyped = new Set(); // (type + question text) already picked
  const picked = [];
  const take = (q) => {
    if (q && !usedTexts.has(q.question)) {
      usedTexts.add(q.question);
      usedTyped.add(`${q.type}:${q.question}`);
      picked.push(q);
      return true;
    }
    return false;
  };
  // Last resort for very short topics: the same stem asked in a
  // different form (a cloze as a typed answer as well as multiple-choice).
  // Only used when no fresh stem exists, so a normal topic never shows
  // the same question twice.
  const takeReuse = (q) => {
    if (q && !usedTyped.has(`${q.type}:${q.question}`)) {
      usedTyped.add(`${q.type}:${q.question}`);
      usedTexts.add(q.question);
      picked.push(q);
      return true;
    }
    return false;
  };

  for (const wantedType of QUIZ_TYPE_PATTERN) {
    if (picked.length >= QUIZ_QUESTIONS_PER_TOPIC) break;
    // First: the best-list question of this type, from an unused sentence.
    const fromBest = best.find((q) =>
      q.type === wantedType && !picked.some((p) => p.source === q.source));
    if (fromBest && take(fromBest)) continue;
    if (wantedType === 'tf') {
      // Fallback: true/false from the earliest sentence that yields one,
      // preferring a "because" sentence (its main claim is the test).
      const tfCandidates = topic.sentences
        .map((s) => ({ sentence: s, q: tfQuestion(s, topic, allTopics, topicFreq, false) }))
        .filter((c) => c.q)
        .sort((a, b) =>
          (/\bbecause\b/i.test(b.sentence) - /\bbecause\b/i.test(a.sentence)));
      const tfPick = tfCandidates.find((c) => !picked.some((p) => p.source === c.sentence))
        || tfCandidates[0];
      if (tfPick && take(tfPick.q)) continue;
    }
    if (wantedType === 'short') {
      // Fallback: a where-from / cause question, then a typed cloze.
      const shortCandidates = topic.sentences
        .map((s) => whereFromQuestion(s, topic) || causeQuestion(s) || shortClozeQuestion(s, topicFreq))
        .filter(Boolean);
      const shortPick = shortCandidates.find((q) => !picked.some((p) => p.source === q.source))
        || shortCandidates[0];
      if (shortPick && take(shortPick)) continue;
    }
    // Any best-list question of this type, sentence reuse allowed.
    const anyOfType = best.find((q) => q.type === wantedType);
    if (anyOfType && take(anyOfType)) continue;
  }

  // Top up: any remaining candidate, in document order, until 5.
  // First pass: fresh stems only. Second pass (short topics only): a
  // stem reused in a different form, so a one-sentence topic still
  // fills all five slots.
  if (picked.length < QUIZ_QUESTIONS_PER_TOPIC) {
    const topUpCandidates = [];
    for (const sentence of topic.sentences) {
      topUpCandidates.push(
        definitionQuestion(sentence, topic, allTopics),
        changeQuestion(sentence),
        consequenceQuestion(sentence, topic, allTopics),
        whyQuestion(sentence, topic, allTopics),
        causeQuestion(sentence),
        convertQuestion(sentence, topic, allTopics),
        clozeQuestion(sentence, topic, allTopics, topicFreq),
        whereFromQuestion(sentence, topic),
        shortClozeQuestion(sentence, topicFreq),
        tfQuestion(sentence, topic, allTopics, topicFreq, false),
        tfQuestion(sentence, topic, allTopics, topicFreq, true),
      );
    }
    for (const q of topUpCandidates) {
      if (picked.length >= QUIZ_QUESTIONS_PER_TOPIC) break;
      take(q);
    }
    if (picked.length < QUIZ_QUESTIONS_PER_TOPIC) {
      for (const q of topUpCandidates) {
        if (picked.length >= QUIZ_QUESTIONS_PER_TOPIC) break;
        takeReuse(q);
      }
    }
  }
  return picked.slice(0, QUIZ_QUESTIONS_PER_TOPIC);
}

/* ============================================================================
   Gemini — optional AI question writer (runtime-pasted key only)
   ----------------------------------------------------------------------------
   The key is pasted at runtime into the "Connect Gemini" field, kept in
   memory + sessionStorage (this browser only), and NEVER committed to the
   repo. Without a key the template engine writes every question and the
   app makes no network calls at all. With a key, Gemini writes the
   questions; if it returns invalid JSON or errors, the code retries once
   and then falls back to the template engine and says so in the UI.
   ========================================================================== */

const GEMINI_MODEL = 'gemini-3.5-flash';
const GEMINI_KEY_STORAGE = 'study-coach-gemini-key';
let geminiKey = null;       // the pasted key, this session only
let geminiConnected = false;

function geminiEndpoint(key) {
  return `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent?key=${encodeURIComponent(key)}`;
}

async function geminiGenerate(key, prompt, maxTokens) {
  const response = await fetch(geminiEndpoint(key), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: { temperature: 0.2, maxOutputTokens: maxTokens || 2048 },
    }),
  });
  if (!response.ok) {
    throw new Error(`Gemini API HTTP ${response.status}`);
  }
  const data = await response.json();
  const text = (data?.candidates?.[0]?.content?.parts || [])
    .map((part) => part.text || '').join('');
  return text.trim();
}

function geminiQuizPrompt(topic) {
  const passages = topic.sentences.map((s, i) => `${i + 1}. ${s}`).join('\n');
  return `You are writing a quiz from a student's lecture notes. Use ONLY the facts in the passages below. If a fact is not in the passages, do not test it. Return JSON only, no other text.

Passages:
${passages}

Write exactly 5 questions, mixing multiple-choice (4 options), true/false, and short-answer. For each question, "source" must be one of the passages above, copied exactly.

Return this JSON shape:
{"questions":[{"type":"mcq","question":"...","options":["...","...","...","..."],"answer":"...","source":"..."},{"type":"tf","question":"...","options":["True","False"],"answer":"True","source":"..."},{"type":"short","question":"...","answer":"...","source":"..."}]}`;
}

/** Validate one Gemini question against the topic's sentences. Returns a
 *  clean question or null (dropped — a template question fills the slot). */
function validateGeminiQuestion(raw, topic) {
  if (!raw || typeof raw !== 'object') return null;
  const type = raw.type;
  if (type !== 'mcq' && type !== 'tf' && type !== 'short') return null;
  const question = typeof raw.question === 'string' ? raw.question.trim() : '';
  const answer = typeof raw.answer === 'string' ? raw.answer.trim() : '';
  const source = typeof raw.source === 'string' ? raw.source.trim() : '';
  if (!question || !answer || !source) return null;
  // The source must be one of the topic's sentences, verbatim.
  const matched = topic.sentences.find((s) => s.trim() === source)
    || topic.sentences.find((s) => s.includes(source) || source.includes(s));
  if (!matched) return null;
  if (type === 'mcq') {
    if (!Array.isArray(raw.options) || raw.options.length < 2) return null;
    const options = [...new Set(raw.options.map((o) => String(o).trim()).filter(Boolean))];
    if (!options.includes(answer)) options.push(answer);
    if (options.length < 4) return null;
    return {
      type, question,
      options: shuffleSeeded(options.slice(0, 4), `gem:${question}`),
      answer, source: matched, engine: 'Gemini',
    };
  }
  if (type === 'tf') {
    if (answer !== 'True' && answer !== 'False') return null;
    return { type, question, options: ['True', 'False'], answer, source: matched, engine: 'Gemini' };
  }
  return { type, question, options: null, answer, source: matched, engine: 'Gemini' };
}

/** Ask Gemini for a topic's quiz. Returns { questions, geminiFailed }.
 *  Invalid JSON or a failed call is retried once, then the template
 *  engine fills every slot and geminiFailed is true. */
async function generateGeminiQuestions(topic, allTopics) {
  const prompt = geminiQuizPrompt(topic);
  let lastError = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const text = await geminiGenerate(geminiKey, prompt);
      const jsonText = text.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
      const parsed = JSON.parse(jsonText);
      const rawList = Array.isArray(parsed) ? parsed : parsed.questions;
      if (!Array.isArray(rawList)) throw new Error('Gemini returned no question list');
      const questions = rawList
        .map((raw) => validateGeminiQuestion(raw, topic))
        .filter(Boolean)
        .slice(0, QUIZ_QUESTIONS_PER_TOPIC);
      // Fill any dropped/incomplete slots with template questions.
      if (questions.length < QUIZ_QUESTIONS_PER_TOPIC) {
        const template = generateTemplateQuestions(topic, allTopics);
        for (const tq of template) {
          if (questions.length >= QUIZ_QUESTIONS_PER_TOPIC) break;
          if (!questions.some((q) => q.question === tq.question)) questions.push(tq);
        }
      }
      return { questions: questions.slice(0, QUIZ_QUESTIONS_PER_TOPIC), geminiFailed: false };
    } catch (err) {
      lastError = err;
    }
  }
  return {
    questions: generateTemplateQuestions(topic, allTopics),
    geminiFailed: true,
    error: lastError,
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

  // Mastery (Day 3): the bar and the next-review date for this topic,
  // from attempts saved in localStorage. Nothing yet → an honest label.
  const record = progressRecord(topic.title);
  const mastery = masteryFor(record);
  const masteryBox = el('div', 'mastery');
  if (mastery === null) {
    masteryBox.append(el('span', 'mastery-label', 'Not attempted yet'));
  } else {
    const bar = el('div', 'mastery-bar');
    const fill = el('div', `mastery-fill ${mastery < 60 ? 'low' : mastery <= 85 ? 'mid' : 'high'}`);
    fill.style.width = `${mastery}%`;
    bar.append(fill);
    masteryBox.append(bar,
      el('span', 'mastery-label', `Mastery ${mastery}% · ${reviewLabel(record)}`));
  }
  card.append(masteryBox);

  const topicActions = el('div', 'actions');
  const quizBtn = el('button', 'btn btn-primary btn-quiz', 'Start quiz');
  quizBtn.type = 'button';
  quizBtn.addEventListener('click', () => startQuiz(topic));
  const flashBtn = el('button', 'btn btn-flashcards', 'Flashcards');
  flashBtn.type = 'button';
  flashBtn.addEventListener('click', () => startFlashcards(topic));
  topicActions.append(quizBtn, flashBtn);
  card.append(topicActions);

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

  // Review queue (Day 3): what the Scheduler says to revisit, from the
  // attempts saved in localStorage. Due today first, then what's coming up.
  const review = el('div', 'review-queue');
  review.append(el('h3', null, 'Review queue'));
  const attempted = plan.topics.filter((topic) => progressRecord(topic.title));
  if (attempted.length === 0) {
    review.append(el('p', 'queue-note',
      'Finish a quiz and your review queue appears here — weak topics come back tomorrow, strong ones in a week or two.'));
  } else {
    const due = attempted.filter((topic) => daysUntil(progressRecord(topic.title).nextReview) <= 0);
    if (due.length) {
      review.append(el('p', 'review-due',
        `Review today: ${due.map((topic) => topic.title).join(', ')}`));
    } else {
      review.append(el('p', 'queue-note', 'Nothing due today — you’re on top of it.'));
    }
    const upcoming = attempted
      .filter((topic) => daysUntil(progressRecord(topic.title).nextReview) > 0)
      .sort((a, b) => progressRecord(a.title).nextReview.localeCompare(progressRecord(b.title).nextReview));
    if (upcoming.length) {
      const list = el('ul', 'review-upcoming');
      for (const topic of upcoming) {
        list.append(el('li', null, `${topic.title} — ${reviewLabel(progressRecord(topic.title))}`));
      }
      review.append(list);
    }
  }
  planSection.append(review);

  for (const topic of plan.topics) {
    planSection.append(renderTopicCard(topic));
  }

  planSection.append(el('p', 'trace-note',
    'Every key point above is a sentence from your notes — nothing invented. ' +
    'Work through the queue in order; each topic builds on the one before it.'));

  const exportActions = el('div', 'actions plan-actions');
  const exportBtn = el('button', 'btn', 'Export plan (.md)');
  exportBtn.type = 'button';
  exportBtn.addEventListener('click', () => exportPlan(plan));
  exportActions.append(exportBtn);
  planSection.append(exportActions);
}

/* ============================================================================
   Quiz UI — one topic, 5 questions, marked as you go.
   ----------------------------------------------------------------------------
   Day 3's Grader marks each answer: MCQ / true-false exactly, short
   answers by keyword overlap (plus a Gemini check when connected). The
   mark and a plain-words explanation, grounded in the source sentence,
   appear under each question. Finishing a quiz records the attempt:
   mastery bars and the review queue update, and the attempt is saved
   in localStorage so progress survives a reload.
   ========================================================================== */

let currentPlan = null; // the plan on screen (topics + their sentences)
let currentQuiz = null; // { topic, questions, index, answered, geminiFailed, results, correctCount }
let quizSelected = null; // the option the user picked for this question

function clearQuiz() {
  currentQuiz = null;
  quizSelected = null;
  const quizSection = document.getElementById('quiz');
  if (quizSection) quizSection.innerHTML = '';
}

/** Start a quiz on a topic. Template questions appear at once; with a
 *  connected Gemini key the app asks Gemini first (one retry, then the
 *  template engine fills in and the UI says so). */
async function startQuiz(topic) {
  const quizSection = document.getElementById('quiz');
  quizSection.innerHTML = '';
  quizSection.append(el('p', 'quiz-loading', 'Writing your quiz…'));
  quizSection.scrollIntoView({ behavior: 'smooth', block: 'start' });

  let questions;
  let geminiFailed = false;
  if (geminiConnected && geminiKey && currentPlan) {
    try {
      const result = await generateGeminiQuestions(topic, currentPlan.topics);
      questions = result.questions;
      geminiFailed = result.geminiFailed;
    } catch (err) {
      questions = generateTemplateQuestions(topic, currentPlan.topics);
      geminiFailed = true;
    }
  } else {
    questions = generateTemplateQuestions(topic, currentPlan ? currentPlan.topics : [topic]);
  }
  currentQuiz = {
    topic, questions, index: 0, answered: false, geminiFailed,
    results: [], // { question, userAnswer, correct, explanation } per answer
    correctCount: 0,
  };
  quizSelected = null;
  renderQuizQuestion();
}

function renderQuizQuestion() {
  const quiz = currentQuiz;
  const quizSection = document.getElementById('quiz');
  quizSection.innerHTML = '';
  if (!quiz || quiz.questions.length === 0) {
    quizSection.append(el('p', 'empty-plan',
      'No questions could be written for this topic — it may be too short. Try a topic with a few full sentences.'));
    return;
  }
  const question = quiz.questions[quiz.index];

  const card = el('div', 'quiz-card');
  card.append(el('h2', null, `Quiz: ${quiz.topic.title}`));
  card.append(el('p', 'quiz-progress',
    `Question ${quiz.index + 1} of ${quiz.questions.length}`));
  if (quiz.geminiFailed) {
    card.append(el('p', 'quiz-fallback-note',
      'Gemini didn’t answer, so these questions come from the template engine.'));
  }

  const stem = el('p', 'quiz-stem', question.question);
  const engineBadge = el('span', `engine-badge engine-${question.engine.toLowerCase()}`,
    question.engine);
  stem.append(document.createTextNode(' '), engineBadge);
  card.append(stem);
  card.append(el('p', 'source-line', `From your notes: “${question.source}”`));

  const optionsBox = el('div', 'quiz-options');
  if (question.type === 'short') {
    const input = el('input', 'quiz-short-input');
    input.type = 'text';
    input.placeholder = 'Type your answer…';
    input.setAttribute('aria-label', 'Your answer');
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') checkQuizAnswer();
    });
    optionsBox.append(input);
  } else {
    for (const option of question.options) {
      const button = el('button', 'btn quiz-option', option);
      button.type = 'button';
      button.addEventListener('click', () => {
        if (quiz.answered) return;
        quizSelected = option;
        optionsBox.querySelectorAll('.quiz-option').forEach((b) => b.classList.remove('selected'));
        button.classList.add('selected');
      });
      optionsBox.append(button);
    }
  }
  card.append(optionsBox);

  const feedback = el('p', 'quiz-feedback');
  feedback.hidden = true;
  card.append(feedback);

  const actions = el('div', 'actions quiz-actions');
  const checkBtn = el('button', 'btn btn-primary', 'Check answer');
  checkBtn.type = 'button';
  checkBtn.addEventListener('click', () => checkQuizAnswer());
  const nextBtn = el('button', 'btn', 'Next question');
  nextBtn.type = 'button';
  nextBtn.hidden = true;
  nextBtn.addEventListener('click', () => {
    quiz.index += 1;
    quiz.answered = false;
    quizSelected = null;
    if (quiz.index >= quiz.questions.length) {
      renderQuizComplete();
    } else {
      renderQuizQuestion();
    }
  });
  const backBtn = el('button', 'btn btn-quiet', 'Back to plan');
  backBtn.type = 'button';
  backBtn.addEventListener('click', () => {
    clearQuiz();
    document.getElementById('plan').scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
  actions.append(checkBtn, nextBtn, backBtn);
  card.append(actions);

  quizSection.append(card);
}

/** Grade the current question with the Grader and show the mark +
 *  explanation. Short answers may ask Gemini (one retry, then the
 *  keyword verdict) — the Check button is disabled while marking so
 *  a slow answer can't be graded twice. */
async function checkQuizAnswer() {
  const quiz = currentQuiz;
  if (!quiz || quiz.answered) return;
  const question = quiz.questions[quiz.index];
  const card = document.querySelector('.quiz-card');
  if (!card) return;

  let userAnswer = '';
  if (question.type === 'short') {
    const input = card.querySelector('.quiz-short-input');
    userAnswer = input ? input.value.trim() : '';
  } else if (quizSelected === null) {
    const feedback = card.querySelector('.quiz-feedback');
    feedback.textContent = 'Pick an answer first.';
    feedback.className = 'quiz-feedback error';
    feedback.hidden = false;
    return;
  } else {
    userAnswer = quizSelected;
  }

  const checkBtn = card.querySelector('.quiz-actions .btn');
  checkBtn.disabled = true;
  const feedback = card.querySelector('.quiz-feedback');
  feedback.textContent = 'Marking…';
  feedback.className = 'quiz-feedback';
  feedback.hidden = false;

  const result = await gradeAnswerAsync(question, userAnswer);
  const correct = result.correct;

  if (question.type === 'short') {
    const input = card.querySelector('.quiz-short-input');
    if (input) input.disabled = true;
  } else {
    card.querySelectorAll('.quiz-option').forEach((button) => {
      button.disabled = true;
      if (button.textContent === question.answer) button.classList.add('correct');
      if (button.textContent === userAnswer && !correct) button.classList.add('wrong');
    });
  }

  quiz.answered = true;
  quiz.results.push({ question, userAnswer, correct, explanation: result.explanation });
  if (correct) quiz.correctCount += 1;

  feedback.textContent = result.explanation;
  feedback.className = `quiz-feedback ${correct ? 'ok' : 'error'}`;
  feedback.hidden = false;

  const buttons = card.querySelectorAll('.quiz-actions .btn');
  buttons[0].hidden = true; // Check answer
  checkBtn.disabled = false;
  const nextBtn = buttons[1];
  nextBtn.hidden = false;
  nextBtn.textContent = quiz.index + 1 >= quiz.questions.length
    ? 'Finish quiz' : 'Next question';
}

function renderQuizComplete() {
  const quiz = currentQuiz;
  const quizSection = document.getElementById('quiz');
  quizSection.innerHTML = '';
  const card = el('div', 'quiz-card');
  const total = quiz.questions.length;
  const correct = quiz.correctCount;
  const percent = total ? Math.round((correct / total) * 100) : 0;

  card.append(el('h2', null, 'Quiz complete'));
  card.append(el('p', 'quiz-score', `${correct} of ${total} correct — ${percent}%`));
  card.append(el('p', null,
    percent < 60
      ? 'Worth another look — this topic is queued for review tomorrow.'
      : percent <= 85
        ? 'Solid — this topic comes back for review in 3 days.'
        : 'Strong — this topic comes back in a week.'));

  const wrong = quiz.results.filter((r) => !r.correct);
  if (wrong.length) {
    card.append(el('h3', 'review-heading', 'What to review'));
    const list = el('ul', 'review-list');
    for (const item of wrong) {
      const li = el('li', null, `${item.question.question} — the answer is ${item.question.answer}.`);
      li.append(document.createElement('br'),
        document.createTextNode(`From your notes: “${item.question.source}”`));
      list.append(li);
    }
    card.append(list);
  }

  // Record the attempt: mastery bars and the review queue update, and the
  // attempt is saved in localStorage so it survives a reload.
  const record = recordAttempt(quiz.topic.title, percent, correct, total);
  card.append(el('p', 'quiz-next-review',
    `Mastery for “${quiz.topic.title}” is now ${record.mastery}%. ` +
    `Next review: ${formatDateShort(record.nextReview)}.`));

  const actions = el('div', 'actions quiz-actions');
  const retakeBtn = el('button', 'btn btn-primary', 'Retake quiz');
  retakeBtn.type = 'button';
  retakeBtn.addEventListener('click', () => startQuiz(quiz.topic));
  const backBtn = el('button', 'btn', 'Back to plan');
  backBtn.type = 'button';
  backBtn.addEventListener('click', () => {
    clearQuiz();
    document.getElementById('plan').scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
  actions.append(retakeBtn, backBtn);
  card.append(actions);
  quizSection.append(card);

  // Refresh the plan so the mastery bars and the review queue show the
  // new attempt.
  if (currentPlan) renderPlan(currentPlan, document.getElementById('plan'));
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
  currentPlan = plan;
  clearQuiz(); // a stale quiz belongs to the old notes, not the new plan
  clearFlashcards();
  renderPlan(plan, document.getElementById('plan'));
  setStatus(
    `Plan ready: ${plan.topicCount} topic${plan.topicCount === 1 ? '' : 's'}, ` +
    `≈ ${plan.totalMinutes} minutes.`, 'ok');
  return true;
}

function loadSampleNotes(notes) {
  const textarea = document.getElementById('notes-input');
  textarea.value = notes;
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
    .addEventListener('click', () => loadSampleNotes(SAMPLE_NOTES));
  document.getElementById('sample-demand-btn')
    .addEventListener('click', () => loadSampleNotes(SAMPLE_NOTES_DEMAND_SUPPLY));
  document.getElementById('clear-btn')
    .addEventListener('click', () => {
      textarea.value = '';
      updateWordCount(textarea);
      showEmptyPlan('Your study plan will appear here — paste your notes above and tap “Build my study plan”, or try the sample notes.');
      setStatus('', '');
      clearQuiz();
      clearFlashcards();
      textarea.focus();
    });
  document.getElementById('file-input')
    .addEventListener('change', (event) => {
      loadFileAsNotes(event.target.files[0]);
      event.target.value = ''; // allow re-uploading the same file
    });

  // ---- Gemini (optional): restore a key saved in this browser ----
  const geminiInput = document.getElementById('gemini-key');
  try {
    const savedKey = sessionStorage.getItem(GEMINI_KEY_STORAGE);
    if (savedKey) {
      geminiKey = savedKey;
      geminiConnected = true;
      geminiInput.value = savedKey;
      setGeminiStatus('Gemini key saved in this browser — connected.', 'ok');
      document.getElementById('gemini-disconnect-btn').hidden = false;
    }
  } catch (err) {
    // Private mode / storage blocked: the key simply won't persist.
  }
  document.getElementById('gemini-connect-btn')
    .addEventListener('click', connectGemini);
  document.getElementById('gemini-disconnect-btn')
    .addEventListener('click', disconnectGemini);
});

/* ============================================================================
   Gemini connection wiring (connect / disconnect)
   ========================================================================== */

function setGeminiStatus(message, kind) {
  const status = document.getElementById('gemini-status');
  status.textContent = message;
  status.className = `status ${kind || ''}`.trim();
}

/** Test the pasted key with a one-word Gemini call. On success the key is
 *  kept in memory + sessionStorage (this browser only); on failure the app
 *  stays on the template engine and says why. */
async function connectGemini() {
  const input = document.getElementById('gemini-key');
  const key = input.value.trim();
  if (!key) {
    setGeminiStatus('Paste your Gemini API key first.', 'error');
    return;
  }
  setGeminiStatus('Checking the key with Gemini…', '');
  try {
    const reply = await geminiGenerate(key, 'Reply with exactly: OK', 16);
    if (!/OK/i.test(reply)) throw new Error('Gemini did not answer as expected');
    geminiKey = key;
    geminiConnected = true;
    try { sessionStorage.setItem(GEMINI_KEY_STORAGE, key); } catch (err) { /* private mode */ }
    setGeminiStatus('Connected — Gemini will write questions when available. The template engine is still the fallback.', 'ok');
    document.getElementById('gemini-disconnect-btn').hidden = false;
  } catch (err) {
    geminiKey = null;
    geminiConnected = false;
    setGeminiStatus(`Couldn’t connect (${err.message}). Check the key and try again — the template engine still works.`, 'error');
  }
}

function disconnectGemini() {
  geminiKey = null;
  geminiConnected = false;
  try { sessionStorage.removeItem(GEMINI_KEY_STORAGE); } catch (err) { /* private mode */ }
  document.getElementById('gemini-key').value = '';
  document.getElementById('gemini-disconnect-btn').hidden = true;
  setGeminiStatus('Disconnected — the template engine writes the questions.', '');
}

/* ============================================================================
   Day 3 — Grader
   ----------------------------------------------------------------------------
   gradeAnswer(question, userAnswer) → { correct, method, explanation }.
   MCQ and true/false are graded exactly. Short answers are graded by
   keyword overlap: the answer is right when it names the key words of
   the expected answer, however it is worded. A borderline short answer
   (some key words, not most) goes to Gemini when a key is connected —
   one retry, then the keyword verdict — so a reworded answer is never
   marked wrong just for different wording. Every explanation is 1–2
   sentences grounded in the question's source sentence from the notes.
   ========================================================================== */

/** Reduce a word to a light stem so "rises", "rising" and "rise" count
 *  as the same word, and "supplied" matches "supply". */
function stemWord(word) {
  let w = word.toLowerCase();
  if (w.length > 4 && w.endsWith('ied')) return `${w.slice(0, -3)}y`;
  if (w.length > 6 && w.endsWith('ment')) w = w.slice(0, -4);
  else if (w.length > 5 && w.endsWith('ing')) w = w.slice(0, -3);
  else if (w.length > 4 && w.endsWith('ed')) w = w.slice(0, -2);
  else if (w.length > 4 && w.endsWith('es')) w = w.slice(0, -2);
  else if (w.length > 3 && w.endsWith('s')) w = w.slice(0, -1);
  return w;
}

/** Two content words match when their stems are equal, or one stem is
 *  a prefix of the other (at least 3 letters: "ris" covers "rise"). */
function wordsMatch(a, b) {
  const sa = stemWord(a);
  const sb = stemWord(b);
  if (sa === sb) return true;
  return (sa.length >= 3 && sb.startsWith(sa)) ||
    (sb.length >= 3 && sa.startsWith(sb));
}

/** Fraction of the expected answer's content words the user's answer
 *  also names (0–1). */
function keywordOverlap(expected, user) {
  const expWords = contentWords(expected);
  if (expWords.length === 0) return 0;
  const userWords = contentWords(user);
  let matched = 0;
  for (const word of expWords) {
    if (userWords.some((u) => wordsMatch(word, u))) matched += 1;
  }
  return matched / expWords.length;
}

/** Grade one answer. Synchronous; the Gemini check for borderline short
 *  answers lives in gradeAnswerAsync below. */
function gradeAnswer(question, userAnswer) {
  const answer = question.answer;
  const source = question.source;
  if (question.type === 'mcq' || question.type === 'tf') {
    const correct = userAnswer === answer;
    return {
      correct,
      method: 'exact',
      explanation: correct
        ? `Correct! Your notes say: “${source}”`
        : `Not quite — the answer is ${answer}. Your notes say: “${source}”`,
    };
  }

  // Short answer.
  const trimmed = (userAnswer || '').trim();
  if (!trimmed) {
    return {
      correct: false,
      method: 'keyword',
      explanation: `You didn’t answer this one — the answer is ${answer}. Your notes say: “${source}”`,
    };
  }
  const overlap = keywordOverlap(answer, trimmed);
  if (overlap >= 0.6) {
    return {
      correct: true,
      method: 'keyword',
      overlap,
      explanation: `Correct — you named the key point: ${answer}. Your notes say: “${source}”`,
    };
  }
  if (overlap <= 0.2) {
    return {
      correct: false,
      method: 'keyword',
      overlap,
      explanation: `Not quite — the answer is ${answer}. Your notes say: “${source}”`,
    };
  }
  return {
    correct: false,
    method: 'keyword-borderline',
    overlap,
    explanation: `Not quite — the answer is ${answer}. Your notes say: “${source}”`,
  };
}

/** Ask Gemini whether a short answer matches the expected answer in
 *  meaning. Returns { match, why } or null (error / bad JSON — retried
 *  once, then the caller falls back to the keyword verdict). */
async function geminiGradeShort(question, userAnswer) {
  const prompt = `You are marking a short quiz answer. The student answered from their own lecture notes. Use only the facts in the source sentence below. Different wording is fine if the meaning matches.

Question: ${question.question}
Expected answer: ${question.answer}
Student's answer: ${userAnswer}
Source sentence from the notes: "${question.source}"

Does the student's answer match the expected answer in meaning? Reply with JSON only, no other text: {"match": true, "why": "one short sentence"} or {"match": false, "why": "one short sentence"}.`;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const text = await geminiGenerate(geminiKey, prompt, 512);
      const jsonText = text.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
      const parsed = JSON.parse(jsonText);
      if (typeof parsed.match !== 'boolean' || typeof parsed.why !== 'string') {
        throw new Error('Bad Gemini grade JSON');
      }
      return { match: parsed.match, why: parsed.why.trim() };
    } catch (err) {
      // Retry once, then fall back to the keyword verdict.
    }
  }
  return null;
}

/** Grade with the Gemini check for borderline short answers. Everything
 *  else is decided by gradeAnswer alone — no network call is made for
 *  MCQ, true/false, or clear-cut short answers. */
async function gradeAnswerAsync(question, userAnswer) {
  const base = gradeAnswer(question, userAnswer);
  if (question.type !== 'short' || base.method !== 'keyword-borderline') return base;
  if (geminiConnected && geminiKey) {
    const gem = await geminiGradeShort(question, userAnswer);
    if (gem) {
      return {
        correct: gem.match,
        method: 'gemini',
        explanation: gem.match
          ? `Correct — ${gem.why} Your notes say: “${question.source}”`
          : `Not quite — ${gem.why} The answer is ${question.answer}. Your notes say: “${question.source}”`,
      };
    }
  }
  // No Gemini verdict: be lenient on a near-miss (half the key words).
  const lenient = base.overlap >= 0.5;
  return {
    ...base,
    correct: lenient,
    method: 'keyword',
    explanation: lenient
      ? `Correct — you named the key point: ${question.answer}. Your notes say: “${question.source}”`
      : base.explanation,
  };
}

/* ============================================================================
   Day 3 — Scheduler (spaced repetition) + progress persistence
   ----------------------------------------------------------------------------
   recordAttempt(topicId, score) stores an attempt and works out the next
   review: under 60% → tomorrow; 60–85% → in 3 days; over 85% → in 7
   days, then 14 on the next strong attempt. Mastery % is the weighted
   recent score (each older attempt counts half as much). Attempts live
   in localStorage under study-coach-progress-v1, so progress survives
   a reload; a bad or missing store simply starts fresh.
   ========================================================================== */

const PROGRESS_STORAGE = 'study-coach-progress-v1';
let progressCache = null;

/** Today's date as a local YYYY-MM-DD string. */
function todayStr() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** A YYYY-MM-DD string, n days after the given YYYY-MM-DD string. */
function addDaysStr(dateStr, days) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const date = new Date(y, m - 1, d + days);
  return todayStrFor(date);
}

function todayStrFor(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** Whole days from today until a YYYY-MM-DD string (0 = today, <0 = overdue). */
function daysUntil(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const target = new Date(y, m - 1, d);
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((target - today) / 86400000);
}

/** "Fri 5 Dec" for a YYYY-MM-DD string. */
function formatDateShort(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('en-GB',
    { weekday: 'short', day: 'numeric', month: 'short' });
}

/** Load the saved progress ({ attempts: { topicId: record } }). A missing
 *  or corrupted store starts fresh — the app never dies on bad storage. */
function loadProgress() {
  if (progressCache) return progressCache;
  try {
    const raw = localStorage.getItem(PROGRESS_STORAGE);
    const parsed = raw ? JSON.parse(raw) : null;
    if (parsed && typeof parsed === 'object' && parsed.attempts
      && typeof parsed.attempts === 'object') {
      progressCache = parsed;
    } else {
      progressCache = { attempts: {} };
    }
  } catch (err) {
    progressCache = { attempts: {} };
  }
  return progressCache;
}

function saveProgress(progress) {
  progressCache = progress;
  try {
    localStorage.setItem(PROGRESS_STORAGE, JSON.stringify(progress));
  } catch (err) {
    // Private mode / storage blocked: progress keeps working in memory.
  }
}

/** The saved record for a topic title (the topic's stable id), or null. */
function progressRecord(topicId) {
  const progress = loadProgress();
  return progress.attempts[topicId] || null;
}

/** Mastery % for a record: the weighted recent score, each older attempt
 *  counting half as much. Null when the topic has never been attempted. */
function masteryFor(record) {
  if (!record || !Array.isArray(record.attempts) || record.attempts.length === 0) {
    return null;
  }
  let weighted = 0;
  let weightSum = 0;
  let weight = 1;
  for (let i = record.attempts.length - 1; i >= 0; i--) {
    weighted += record.attempts[i].score * weight;
    weightSum += weight;
    weight *= 0.5;
  }
  return Math.round(weighted / weightSum);
}

/** Plain-words review status for a record ("Review today", "Review in
 *  3 days (Fri 5 Dec)", "Not attempted yet"). */
function reviewLabel(record) {
  if (!record) return 'Not attempted yet';
  const n = daysUntil(record.nextReview);
  if (n <= 0) return 'Review today';
  if (n === 1) return `Review tomorrow (${formatDateShort(record.nextReview)})`;
  return `Review in ${n} days (${formatDateShort(record.nextReview)})`;
}

/** Record a finished quiz on a topic. score is 0–100. Returns the
 *  updated record (mastery + next review included). */
function recordAttempt(topicId, score, correct, total) {
  const progress = loadProgress();
  const record = progress.attempts[topicId] || { attempts: [], intervalDays: 0 };
  record.attempts.push({ date: todayStr(), score, correct, total });
  if (score < 60) {
    record.intervalDays = 1;
  } else if (score <= 85) {
    record.intervalDays = 3;
  } else {
    record.intervalDays = (record.intervalDays === 7 ? 14 : 7);
  }
  record.nextReview = addDaysStr(todayStr(), record.intervalDays);
  record.mastery = masteryFor(record);
  progress.attempts[topicId] = record;
  saveProgress(progress);
  return record;
}

/* ============================================================================
   Day 3 — Export plan (.md download)
   ========================================================================== */

/** The plan as Markdown: today's queue with mastery and review dates,
 *  the review queue, then every topic with its summary, key points and
 *  progress. */
function planMarkdown(plan) {
  const lines = [];
  lines.push('# Study plan', '');
  lines.push(`Built from your notes · ${todayStr()}`, '');
  lines.push('## Today’s queue', '');
  for (const topic of plan.topics) {
    const record = progressRecord(topic.title);
    const mastery = masteryFor(record);
    lines.push(`- ${topic.title} — ≈ ${topic.minutes} min` +
      (mastery === null ? '' : ` — mastery ${mastery}% — ${reviewLabel(record)}`));
  }
  lines.push('', '## Review queue', '');
  const due = plan.topics.filter((topic) => {
    const record = progressRecord(topic.title);
    return record && daysUntil(record.nextReview) <= 0;
  });
  lines.push(due.length
    ? `- Review today: ${due.map((topic) => topic.title).join(', ')}`
    : '- Nothing due today.');
  for (const topic of plan.topics) {
    const record = progressRecord(topic.title);
    if (record && daysUntil(record.nextReview) > 0) {
      lines.push(`- ${topic.title} — ${reviewLabel(record)}`);
    }
  }
  lines.push('');
  for (const topic of plan.topics) {
    lines.push(`## ${topic.order}. ${topic.title} (≈ ${topic.minutes} min)`, '');
    lines.push(topic.summary, '');
    lines.push('Key points:', '');
    for (const point of topic.keyPoints) lines.push(`- ${point}`);
    const record = progressRecord(topic.title);
    if (record) {
      lines.push('',
        `Mastery: ${masteryFor(record)}% (${record.attempts.length} ` +
        `attempt${record.attempts.length === 1 ? '' : 's'}) · ` +
        `Next review: ${formatDateShort(record.nextReview)}`);
    }
    lines.push('');
  }
  return lines.join('\n');
}

/** Download the plan as study-plan.md. */
function exportPlan(plan) {
  const blob = new Blob([planMarkdown(plan)], { type: 'text/markdown' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'study-plan.md';
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/* ============================================================================
   Day 3 — Flashcards
   ----------------------------------------------------------------------------
   buildFlashcards(topic) turns the topic's quiz questions into flip
   cards: the question on the front, the answer on the back, each card
   carrying its source sentence from the notes. The cards come from the
   same template engine as the quiz, so nothing is invented and a card
   only exists if its sentence is in the notes.
   ========================================================================== */

function buildFlashcards(topic, allTopics) {
  const questions = generateTemplateQuestions(topic, allTopics);
  return questions.map((q) => ({
    front: q.question,
    back: q.answer,
    source: q.source,
    type: q.type,
  }));
}

let currentFlashcards = null; // { topic, cards, index, flipped }

function clearFlashcards() {
  currentFlashcards = null;
  const section = document.getElementById('flashcards');
  if (section) section.innerHTML = '';
}

function startFlashcards(topic) {
  const cards = buildFlashcards(topic, currentPlan ? currentPlan.topics : [topic]);
  currentFlashcards = { topic, cards, index: 0, flipped: false };
  renderFlashcards();
  document.getElementById('flashcards').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function renderFlashcards() {
  const section = document.getElementById('flashcards');
  section.innerHTML = '';
  const fc = currentFlashcards;
  if (!fc || fc.cards.length === 0) {
    section.append(el('p', 'empty-plan',
      'No flashcards could be made for this topic — it may be too short. Try a topic with a few full sentences.'));
    return;
  }
  const card = fc.cards[fc.index];

  const wrap = el('div', 'flashcard-wrap');
  wrap.append(el('h2', null, `Flashcards: ${fc.topic.title}`));
  wrap.append(el('p', 'quiz-progress', `Card ${fc.index + 1} of ${fc.cards.length}`));

  const flash = el('div', 'flashcard');
  flash.tabIndex = 0;
  flash.setAttribute('role', 'button');
  flash.setAttribute('aria-label', 'Flashcard — activate to flip');
  const inner = el('div', 'flashcard-inner');
  const front = el('div', 'flashcard-face flashcard-front');
  front.append(el('p', 'flashcard-label', 'Question'),
    el('p', 'flashcard-text', card.front));
  const back = el('div', 'flashcard-face flashcard-back');
  back.append(el('p', 'flashcard-label', 'Answer'),
    el('p', 'flashcard-text', card.back),
    el('p', 'source-line', `From your notes: “${card.source}”`));
  inner.append(front, back);
  flash.append(inner);

  const actions = el('div', 'actions quiz-actions');
  const flipBtn = el('button', 'btn', 'Show answer');
  flipBtn.type = 'button';
  const flip = () => {
    fc.flipped = !fc.flipped;
    flash.classList.toggle('flipped', fc.flipped);
    flipBtn.textContent = fc.flipped ? 'Show question' : 'Show answer';
  };
  flipBtn.addEventListener('click', flip);
  flash.addEventListener('click', flip);
  flash.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      flip();
    }
  });
  const prevBtn = el('button', 'btn', 'Previous');
  prevBtn.type = 'button';
  prevBtn.disabled = fc.index === 0;
  prevBtn.addEventListener('click', () => {
    fc.index -= 1;
    fc.flipped = false;
    renderFlashcards();
  });
  const nextBtn = el('button', 'btn btn-primary',
    fc.index + 1 >= fc.cards.length ? 'Back to plan' : 'Next card');
  nextBtn.type = 'button';
  nextBtn.addEventListener('click', () => {
    if (fc.index + 1 >= fc.cards.length) {
      clearFlashcards();
      document.getElementById('plan').scrollIntoView({ behavior: 'smooth', block: 'start' });
    } else {
      fc.index += 1;
      fc.flipped = false;
      renderFlashcards();
    }
  });
  actions.append(flipBtn, prevBtn, nextBtn);
  wrap.append(flash, actions);
  section.append(wrap);
}
