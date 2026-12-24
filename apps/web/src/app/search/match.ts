import type { SearchEntry } from "./feature-index";

export type SearchResult = { entry: SearchEntry; score: number };
export type SearchResults = {
  pages: SearchResult[];
  tasks: SearchResult[];
  /** Words used for highlighting, including the singular of a plural word. */
  terms: string[];
};

/** Lower-case words; hyphens and punctuation separate words, so "extra-hours" matches "extra hours". */
function normalize(text: string) {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

export function queryTokens(query: string) {
  const text = normalize(query);
  return text ? text.split(" ") : [];
}

function variants(token: string) {
  // Forgive plurals: "swaps" also finds "swap".
  return token.length > 3 && token.endsWith("s") ? [token, token.slice(0, -1)] : [token];
}

function textScore(text: string, token: string, prefix: number, word: number, inside: number) {
  if (text.startsWith(token)) return prefix;
  if (text.includes(` ${token}`)) return word;
  return token.length >= 3 && text.includes(token) ? inside : 0;
}

type Prepared = { entry: SearchEntry; title: string; keywords: string[]; description: string };

function tokenScore(item: Prepared, token: string) {
  let best = 0;
  for (const [index, variant] of variants(token).entries()) {
    const penalty = index === 0 ? 0 : 2;
    const title = textScore(item.title, variant, 100, 80, 50);
    const keyword = Math.max(
      0,
      ...item.keywords.map((text) => textScore(text, variant, 40, 40, 25)),
    );
    const description = textScore(item.description, variant, 12, 12, 6);
    best = Math.max(best, Math.max(title, keyword, description) - penalty);
  }
  return best;
}

/**
 * Case-insensitive search where every word must match the title, a keyword, the
 * or the description. Title matches rank above keywords, and
 * keywords above descriptions.
 */
export function searchFeatures(entries: SearchEntry[], query: string): SearchResults {
  const tokens = queryTokens(query);
  if (tokens.length === 0)
    return {
      pages: entries.filter((entry) => entry.kind === "page").map((entry) => ({ entry, score: 0 })),
      tasks: [],
      terms: [],
    };
  const phrase = tokens.join(" ");
  const results: SearchResult[] = [];
  for (const entry of entries) {
    const item: Prepared = {
      entry,
      title: normalize(entry.title),
      keywords: entry.keywords.map(normalize),
      description: normalize(entry.description),
    };
    let score = 0;
    for (const token of tokens) {
      const value = tokenScore(item, token);
      if (value === 0) {
        score = 0;
        break;
      }
      score += value;
    }
    if (score === 0) continue;
    if (tokens.length > 1 && item.title.startsWith(phrase)) score += 30;
    results.push({ entry, score });
  }
  // Array sort is stable, so equal scores keep the index order.
  results.sort((a, b) => b.score - a.score);
  return {
    pages: results.filter((result) => result.entry.kind === "page"),
    tasks: results.filter((result) => result.entry.kind !== "page"),
    terms: [...new Set(tokens.flatMap((token) => variants(token)))],
  };
}

function escape(text: string) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Splits text into plain and matched parts for highlighting. Words shorter than three
 * letters are highlighted only at the start of a word.
 */
export function highlightParts(text: string, terms: string[]) {
  if (terms.length === 0) return [{ text, match: false }];
  const sorted = [...terms].sort((a, b) => b.length - a.length);
  const pattern = new RegExp(
    sorted
      .map((term) => (term.length >= 3 ? escape(term) : `(?<![\\p{L}\\p{N}])${escape(term)}`))
      .join("|"),
    "giu",
  );
  const parts: { text: string; match: boolean }[] = [];
  let last = 0;
  for (const found of text.matchAll(pattern)) {
    const start = found.index;
    if (found[0].length === 0) continue;
    if (start > last) parts.push({ text: text.slice(last, start), match: false });
    parts.push({ text: found[0], match: true });
    last = start + found[0].length;
  }
  if (last < text.length) parts.push({ text: text.slice(last), match: false });
  return parts;
}
