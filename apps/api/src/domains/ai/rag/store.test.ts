import { describe, expect, it, vi } from "vitest";
import { loadChronosKnowledgeBase } from "./knowledge-base.js";
import { ChronosRagRetriever } from "./retriever.js";
import { computeChunkHash, type RagVectorStore } from "./store.js";

describe("MongoDB RAG Vector Store integration", () => {
  it("computes deterministic content hashes that change when chunk text changes", () => {
    const kb = loadChronosKnowledgeBase();
    const first = kb.chunks[0];
    expect(first).toBeDefined();
    if (!first) return;

    const hashA = computeChunkHash(first);
    const hashB = computeChunkHash({ ...first });
    const hashModified = computeChunkHash({ ...first, content: `${first.content}\nUpdated rule` });

    expect(hashA).toBe(hashB);
    expect(hashA).not.toBe(hashModified);
  });

  it("reuses persisted embeddings from RagVectorStore and saves newly computed ones", async () => {
    const kb = loadChronosKnowledgeBase();
    const persisted = new Map<string, number[]>();

    const store: RagVectorStore = {
      syncChunks: vi.fn().mockResolvedValue(undefined),
      loadEmbeddings: vi.fn().mockImplementation(async (ids: readonly string[]) => {
        const out = new Map<string, number[]>();
        for (const id of ids) {
          const vec = persisted.get(id);
          if (vec) out.set(id, vec);
        }
        return out;
      }),
      saveEmbeddings: vi
        .fn()
        .mockImplementation(
          async (entries: readonly { chunkId: string; embedding: number[] }[]) => {
            for (const entry of entries) {
              persisted.set(entry.chunkId, entry.embedding);
            }
          },
        ),
    };

    const embedBatch = vi
      .fn()
      .mockImplementation(async (texts: string[]) => texts.map(() => [0.5, 0.5, 0.5]));

    // Cold server instance #1: computes & persists chunk embeddings
    const retriever1 = new ChronosRagRetriever(kb, { embedBatch }, store, "gemini-embedding-001");
    await retriever1.search({
      query: "group swap request",
      callerRole: "normal-student",
      limit: 3,
    });

    expect(store.syncChunks).toHaveBeenCalledTimes(1);
    expect(store.saveEmbeddings).toHaveBeenCalledTimes(1);
    expect(persisted.size).toBeGreaterThan(0);

    // Simulated server restart (new ChronosRagRetriever with empty in-memory cache, same store)
    embedBatch.mockClear();
    const retriever2 = new ChronosRagRetriever(kb, { embedBatch }, store, "gemini-embedding-001");
    await retriever2.search({
      query: "group swap request",
      callerRole: "normal-student",
      limit: 3,
    });

    // Only the query itself (1 text) needed embedding — all candidate chunks came from persisted store!
    expect(embedBatch).toHaveBeenCalledTimes(1);
    expect(embedBatch.mock.calls[0]?.[0]).toHaveLength(1);
  });
});
