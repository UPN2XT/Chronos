import { loadChronosKnowledgeBase } from "./knowledge-base.js";
import { createMongoRagVectorStore, type RagVectorStore } from "./store.js";
import type {
  ChronosKnowledgeBase,
  KnowledgeChunk,
  RagEmbeddingProvider,
  RagSearchOptions,
  RetrievedChunk,
} from "./types.js";

const STOPWORDS = new Set([
  "a",
  "about",
  "all",
  "am",
  "an",
  "and",
  "any",
  "are",
  "as",
  "at",
  "be",
  "been",
  "being",
  "but",
  "by",
  "can",
  "could",
  "did",
  "do",
  "does",
  "doing",
  "for",
  "from",
  "get",
  "got",
  "had",
  "has",
  "have",
  "he",
  "her",
  "here",
  "him",
  "his",
  "how",
  "i",
  "if",
  "in",
  "into",
  "is",
  "it",
  "its",
  "just",
  "may",
  "me",
  "might",
  "more",
  "must",
  "my",
  "need",
  "no",
  "not",
  "of",
  "on",
  "or",
  "our",
  "out",
  "please",
  "she",
  "should",
  "so",
  "some",
  "tell",
  "than",
  "that",
  "the",
  "their",
  "them",
  "then",
  "there",
  "these",
  "they",
  "this",
  "to",
  "up",
  "us",
  "very",
  "want",
  "was",
  "we",
  "were",
  "what",
  "when",
  "where",
  "which",
  "who",
  "why",
  "will",
  "with",
  "would",
  "you",
  "your",
]);

const DOMAIN_SYNONYMS: Readonly<Record<string, readonly string[]>> = {
  gpa: ["transcript", "academic", "standing", "grade", "cgpa"],
  cgpa: ["gpa", "transcript", "academic", "standing"],
  transcript: ["gpa", "grade", "academic", "record", "history"],
  swap: ["group", "exchange", "switch", "transfer", "slot"],
  switch: ["swap", "group", "change", "slot"],
  exchange: ["swap", "group"],
  money: ["fee", "payment", "refund", "wallet", "installment", "extra", "hour"],
  pay: ["payment", "fee", "wallet", "installment", "extra", "hour"],
  payment: ["pay", "fee", "wallet", "installment", "refund", "extra", "hour"],
  fee: ["payment", "refund", "wallet", "installment", "extra", "hour", "credit"],
  refund: ["wallet", "fee", "payment", "extra", "hour", "credit", "cancel"],
  wallet: ["refund", "fee", "payment", "balance", "installment", "extra"],
  installment: ["payment", "fee", "wallet", "extra", "hour"],
  tuition: ["fee", "payment", "extra", "hour", "wallet"],
  probation: ["academic", "standing", "warning", "email", "alert", "advising"],
  standing: ["academic", "probation", "warning", "gpa"],
  warning: ["probation", "standing", "email", "alert", "notification"],
  timetable: ["schedule", "weekly", "slot", "class", "lecture", "tutorial"],
  classes: ["schedule", "weekly", "timetable", "slot", "course"],
  class: ["schedule", "weekly", "timetable", "slot", "course"],
  schedule: ["timetable", "weekly", "slot", "course", "group"],
  weekly: ["schedule", "timetable", "slot"],
  graduation: ["plan", "exit", "exam", "bachelor", "project", "semester"],
  graduate: ["graduation", "plan", "exit", "exam", "bachelor"],
  exit: ["graduation", "exam", "plan"],
  exam: ["exit", "graduation", "plan"],
  calendar: ["google", "sync", "export", "ics", "schedule"],
  google: ["calendar", "sync", "oauth"],
  sync: ["google", "calendar", "schedule"],
  password: ["reset", "otp", "login", "email", "account"],
  otp: ["password", "reset", "email", "login"],
  login: ["log", "password", "account", "active", "email"],
  deactivate: ["activate", "account", "login", "disable"],
  activate: ["deactivate", "account", "login"],
  notification: ["alert", "email", "notify", "bell"],
  notify: ["notification", "email", "alert"],
  email: ["notification", "alert", "warning", "otp"],
  prereq: ["prerequisite", "course", "curriculum"],
  prerequisite: ["prereq", "course", "curriculum"],
  credit: ["hour", "extra", "limit", "load", "course"],
  credits: ["hour", "extra", "limit", "load", "course"],
  hour: ["credit", "extra", "limit", "load"],
  hours: ["credit", "extra", "limit", "load"],
  drop: ["course", "schedule", "add", "withdraw", "refund"],
  add: ["course", "schedule", "drop", "register", "extra"],
  withdraw: ["drop", "course", "refund"],
  advisor: ["advising", "meeting", "approval", "student"],
  advising: ["advisor", "student", "probation", "approval", "plan"],
  coordinator: ["schedule", "group", "capacity", "override", "room"],
  admin: ["administrator", "account", "user", "role"],
  administrator: ["admin", "account", "user", "role"],
  room: ["reservation", "booking", "hall", "availability", "closure"],
  rooms: ["room", "reservation", "booking", "availability"],
  book: ["reservation", "room", "booking", "reserve"],
  booking: ["reservation", "room", "book", "hall"],
  reserve: ["reservation", "room", "booking"],
  reservation: ["room", "booking", "reserve", "cancel"],
  hall: ["lecture", "room", "request", "approval", "club", "event"],
  closure: ["room", "block", "cancel", "reservation", "staff"],
  club: ["head", "hall", "student", "request"],
  event: ["advisor", "hall", "request", "booking"],
  events: ["event", "advisor", "hall"],
  marketplace: ["swap", "match", "cycle", "exchange", "confirm"],
  match: ["marketplace", "swap", "confirm", "decline"],
  mandatory: ["removal", "course", "failed", "advising"],
  removal: ["mandatory", "course", "request", "coordinator"],
  reversal: ["refund", "cancel", "extra", "hour", "wallet"],
  builder: ["timetable", "draft", "advising", "preview", "group"],
  confirm: ["confirmation", "action", "approve", "cancel"],
  mcp: ["agent", "connect", "ai"],
  insight: ["insights", "trend", "analytics", "recommendation", "probation", "gpa", "advisory"],
  insights: ["insight", "trend", "analytics", "recommendation", "probation", "gpa", "advisory"],
  trend: ["trends", "insight", "insights", "analytics", "gpa", "probation", "progress"],
  trends: ["trend", "insight", "insights", "analytics", "gpa", "probation", "progress"],
  analytics: ["insight", "insights", "trend", "trends", "gpa", "probation", "recommendation"],
  "gpa trend": ["insight", "insights", "trend", "gpa", "probation", "analytics"],
  "probation trend": ["insight", "insights", "trend", "probation", "standing", "analytics"],
  recommendation: ["recommendations", "insight", "insights", "advisory", "semester", "regenerate"],
  recommendations: ["recommendation", "insight", "insights", "advisory", "semester", "regenerate"],
  "semester recommendation": [
    "recommendation",
    "recommendations",
    "notification",
    "term",
    "insight",
    "insights",
    "advisory",
  ],
  "at-risk": ["probation", "flagged", "insight", "insights", "trend", "failed", "behind"],
  risk: ["at-risk", "probation", "flagged", "insight", "insights", "trend", "behind"],
  "out of date": ["stale", "outdated", "cached", "regenerate", "insight", "insights"],
  stale: ["outdated", "cached", "regenerate", "insight", "insights", "recommendation"],
  outdated: ["stale", "cached", "regenerate", "insight", "insights", "recommendation"],
  regenerate: ["refresh", "cached", "stale", "insight", "insights", "recommendation", "confirm"],
};

const BM25_K1 = 1.5;
const BM25_B = 0.75;
const EXACT_MATCH_SCORE = 100;
const SEMANTIC_WEIGHT = 8;

type IndexedChunk = {
  chunk: KnowledgeChunk;
  termFreqs: Map<string, number>;
  titleTerms: Set<string>;
  length: number;
};

function normalizeToken(token: string): string {
  if (token.length <= 3) {
    return token;
  }
  if (token.endsWith("ies") && token.length > 4) {
    return `${token.slice(0, -3)}y`;
  }
  if (token.endsWith("ing") && token.length > 5) {
    return token.slice(0, -3);
  }
  if (token.endsWith("ed") && token.length > 4) {
    return token.slice(0, -2);
  }
  if (token.endsWith("es") && token.length > 4 && !token.endsWith("ses")) {
    return token.slice(0, -1);
  }
  if (token.endsWith("s") && !token.endsWith("ss") && token.length > 3) {
    return token.slice(0, -1);
  }
  return token;
}

function tokenize(text: string): string[] {
  const rawTokens = text.toLowerCase().match(/[a-z0-9]+/g) ?? [];
  const result: string[] = [];
  for (const raw of rawTokens) {
    if (raw.length < 2 || STOPWORDS.has(raw)) {
      continue;
    }
    result.push(raw);
    const stem = normalizeToken(raw);
    if (stem !== raw && stem.length >= 2 && !STOPWORDS.has(stem)) {
      result.push(stem);
    }
  }
  return result;
}

function expandQueryTerms(query: string): Map<string, number> {
  const weightedTerms = new Map<string, number>();
  const baseTokens = tokenize(query);

  const addWeight = (term: string, weight: number): void => {
    const existing = weightedTerms.get(term);
    if (existing === undefined || weight > existing) {
      weightedTerms.set(term, weight);
    }
  };

  for (const token of baseTokens) {
    addWeight(token, 1.0);
    const synonyms = DOMAIN_SYNONYMS[token];
    if (synonyms) {
      for (const synonym of synonyms) {
        for (const synToken of tokenize(synonym)) {
          addWeight(synToken, 0.45);
        }
      }
    }
  }

  const normalizedQuery = query.toLowerCase().replace(/-/g, " ");
  for (const [key, synonyms] of Object.entries(DOMAIN_SYNONYMS)) {
    if (!key.includes(" ") && !key.includes("-")) {
      continue;
    }
    const normalizedKey = key.replace(/-/g, " ");
    if (normalizedQuery.includes(normalizedKey)) {
      for (const synonym of synonyms) {
        for (const synToken of tokenize(synonym)) {
          addWeight(synToken, 0.55);
        }
      }
    }
  }

  return weightedTerms;
}

function cosineSimilarity(a: readonly number[], b: readonly number[]): number {
  const len = Math.min(a.length, b.length);
  if (len === 0) {
    return 0;
  }
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < len; i += 1) {
    const va = a[i] ?? 0;
    const vb = b[i] ?? 0;
    dot += va * vb;
    normA += va * va;
    normB += vb * vb;
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  if (denom === 0) {
    return 0;
  }
  return dot / denom;
}

function normalizeRole(role?: string): string | undefined {
  if (!role) {
    return undefined;
  }
  const trimmed = role.trim().toLowerCase();
  return trimmed.length > 0 ? trimmed : undefined;
}

function computePermission(chunk: KnowledgeChunk, callerRole?: string): boolean | undefined {
  const normalized = normalizeRole(callerRole);
  if (!normalized) {
    return undefined;
  }
  if (!chunk.allowedRoles || chunk.allowedRoles.length === 0) {
    return true;
  }
  return chunk.allowedRoles.includes(normalized);
}

function toRetrievedChunk(
  chunk: KnowledgeChunk,
  score: number,
  callerRole?: string,
): RetrievedChunk {
  const permitted = computePermission(chunk, callerRole);
  if (permitted === undefined) {
    return { ...chunk, score };
  }
  return { ...chunk, score, permittedForRole: permitted };
}

export function formatRetrievedContext(chunks: RetrievedChunk[], callerRole: string): string {
  if (chunks.length === 0) {
    return `No Chronos knowledge entries were retrieved for role "${callerRole}".`;
  }

  const normalizedRole = normalizeRole(callerRole) ?? callerRole;
  const lines: string[] = [
    `Retrieved Chronos knowledge for caller role "${normalizedRole}" (${chunks.length} entries):`,
  ];

  for (let i = 0; i < chunks.length; i += 1) {
    const chunk = chunks[i];
    if (!chunk) {
      continue;
    }

    const permissionLabel =
      chunk.category === "workflow"
        ? chunk.permittedForRole === false
          ? `RESTRICTED for ${normalizedRole} (allowed: ${chunk.allowedRoles?.join(", ") || "none"})`
          : `PERMITTED for ${normalizedRole}`
        : "GENERAL POLICY / REFERENCE";

    lines.push(
      "",
      `[${i + 1}] ${chunk.title} (${chunk.category} | ${permissionLabel} | source: ${chunk.source})`,
      chunk.content,
    );
  }

  return lines.join("\n");
}

export class ChronosRagRetriever {
  private readonly kb: ChronosKnowledgeBase;
  private readonly embeddingProvider: RagEmbeddingProvider | undefined;
  private readonly vectorStore: RagVectorStore | undefined;
  private readonly embeddingModel: string;
  private readonly indexed: IndexedChunk[];
  private readonly docFreq: Map<string, number>;
  private readonly avgDocLen: number;
  private readonly embeddingCache = new Map<string, number[]>();

  constructor(
    knowledgeBase: ChronosKnowledgeBase,
    embeddingProvider?: RagEmbeddingProvider,
    vectorStore?: RagVectorStore,
    embeddingModel = process.env.GEMINI_EMBEDDING_MODEL?.trim() || "gemini-embedding-001",
  ) {
    this.kb = knowledgeBase;
    this.embeddingProvider = embeddingProvider;
    this.vectorStore = vectorStore;
    this.embeddingModel = embeddingModel;
    this.docFreq = new Map<string, number>();
    this.indexed = [];

    let totalLen = 0;
    for (const chunk of this.kb.chunks) {
      const textTokens = tokenize(`${chunk.title} ${chunk.content} ${chunk.keywords.join(" ")}`);
      const titleTerms = new Set(tokenize(`${chunk.title} ${chunk.keywords.join(" ")}`));
      const termFreqs = new Map<string, number>();

      for (const token of textTokens) {
        termFreqs.set(token, (termFreqs.get(token) ?? 0) + 1);
      }

      for (const uniqueTerm of termFreqs.keys()) {
        this.docFreq.set(uniqueTerm, (this.docFreq.get(uniqueTerm) ?? 0) + 1);
      }

      totalLen += textTokens.length;
      this.indexed.push({
        chunk,
        termFreqs,
        titleTerms,
        length: Math.max(textTokens.length, 1),
      });
    }

    this.avgDocLen = this.indexed.length > 0 ? totalLen / this.indexed.length : 1;
  }

  getWorkflowById(id: number, callerRole?: string): RetrievedChunk | null {
    const chunk = this.kb.workflowChunks.get(id);
    if (!chunk) {
      return null;
    }
    return toRetrievedChunk(chunk, EXACT_MATCH_SCORE, callerRole);
  }

  formatRetrievedContext(chunks: RetrievedChunk[], callerRole: string): string {
    return formatRetrievedContext(chunks, callerRole);
  }

  async search(options: RagSearchOptions): Promise<RetrievedChunk[]> {
    const query = options.query.trim();
    if (!query) {
      return [];
    }

    const limit = Math.max(1, options.limit ?? 8);
    const includeCurriculum = options.includeCurriculum ?? true;
    const callerRole = options.callerRole;

    const queryTerms = expandQueryTerms(query);
    const totalDocs = Math.max(this.indexed.length, 1);

    const scored: Array<{ chunk: KnowledgeChunk; score: number }> = [];

    for (const entry of this.indexed) {
      if (!includeCurriculum && entry.chunk.category === "curriculum") {
        continue;
      }

      let score = 0;

      // BM25 lexical score
      for (const [term, queryWeight] of queryTerms.entries()) {
        const tf = entry.termFreqs.get(term);
        if (!tf) {
          continue;
        }
        const df = this.docFreq.get(term) ?? 1;
        const idf = Math.log(1 + (totalDocs - df + 0.5) / (df + 0.5));
        const numerator = tf * (BM25_K1 + 1);
        const denominator = tf + BM25_K1 * (1 - BM25_B + BM25_B * (entry.length / this.avgDocLen));
        let termScore = idf * (numerator / denominator) * queryWeight;

        if (entry.titleTerms.has(term)) {
          termScore *= 1.6;
        }
        score += termScore;
      }

      if (score > 0) {
        scored.push({ chunk: entry.chunk, score });
      }
    }

    scored.sort((a, b) => b.score - a.score);

    // Optional semantic re-ranking on top candidates only (lazy-computed + cached)
    if (this.embeddingProvider && scored.length > 0) {
      const candidateCount = Math.min(scored.length, Math.max(limit * 3, 20));
      const candidates = scored.slice(0, candidateCount);
      await this.applySemanticBoost(query, candidates);
      candidates.sort((a, b) => b.score - a.score);
      return candidates
        .slice(0, limit)
        .map((item) => toRetrievedChunk(item.chunk, item.score, callerRole));
    }

    return scored
      .slice(0, limit)
      .map((item) => toRetrievedChunk(item.chunk, item.score, callerRole));
  }

  private async applySemanticBoost(
    query: string,
    candidates: Array<{ chunk: KnowledgeChunk; score: number }>,
  ): Promise<void> {
    if (!this.embeddingProvider) {
      return;
    }

    if (this.vectorStore) {
      await this.vectorStore.syncChunks(this.kb.chunks);
      const missingInMemory = candidates
        .map((c) => c.chunk.id)
        .filter((id) => !this.embeddingCache.has(id));
      if (missingInMemory.length > 0) {
        const persisted = await this.vectorStore.loadEmbeddings(
          missingInMemory,
          this.embeddingModel,
        );
        for (const [chunkId, vec] of persisted) {
          this.embeddingCache.set(chunkId, vec);
        }
      }
    }

    const uncachedChunks: KnowledgeChunk[] = [];
    for (const candidate of candidates) {
      if (!this.embeddingCache.has(candidate.chunk.id)) {
        uncachedChunks.push(candidate.chunk);
      }
    }

    const textsToEmbed = [
      query,
      ...uncachedChunks.map((chunk) => `${chunk.title}\n${chunk.content.slice(0, 800)}`),
    ];

    let embeddings: number[][] | null = null;
    try {
      embeddings = await this.embeddingProvider.embedBatch(textsToEmbed);
    } catch {
      return;
    }

    if (!embeddings || embeddings.length === 0) {
      return;
    }

    const queryEmbedding = embeddings[0];
    if (!queryEmbedding || queryEmbedding.length === 0) {
      return;
    }

    const newlyComputed: { chunkId: string; embedding: number[] }[] = [];
    for (let i = 0; i < uncachedChunks.length; i += 1) {
      const chunk = uncachedChunks[i];
      const vec = embeddings[i + 1];
      if (chunk && vec && vec.length > 0) {
        this.embeddingCache.set(chunk.id, vec);
        newlyComputed.push({ chunkId: chunk.id, embedding: vec });
      }
    }

    if (this.vectorStore && newlyComputed.length > 0) {
      await this.vectorStore.saveEmbeddings(newlyComputed, this.embeddingModel);
    }

    for (const candidate of candidates) {
      const chunkEmbedding = this.embeddingCache.get(candidate.chunk.id);
      if (chunkEmbedding) {
        const similarity = cosineSimilarity(queryEmbedding, chunkEmbedding);
        if (similarity > 0) {
          candidate.score += similarity * SEMANTIC_WEIGHT;
        }
      }
    }
  }
}

let defaultRetriever: ChronosRagRetriever | null = null;
const providerRetrievers = new WeakMap<RagEmbeddingProvider, ChronosRagRetriever>();

export function getChronosRagRetriever(
  embeddingProvider?: RagEmbeddingProvider,
): ChronosRagRetriever {
  if (!embeddingProvider) {
    if (!defaultRetriever) {
      defaultRetriever = new ChronosRagRetriever(
        loadChronosKnowledgeBase(),
        undefined,
        createMongoRagVectorStore(),
      );
    }
    return defaultRetriever;
  }

  const existing = providerRetrievers.get(embeddingProvider);
  if (existing) {
    return existing;
  }

  const created = new ChronosRagRetriever(
    loadChronosKnowledgeBase(),
    embeddingProvider,
    createMongoRagVectorStore(),
  );
  providerRetrievers.set(embeddingProvider, created);
  return created;
}
