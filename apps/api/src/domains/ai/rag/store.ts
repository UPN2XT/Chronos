import { createHash } from "node:crypto";
import mongoose, { Schema } from "mongoose";
import type { KnowledgeChunk } from "./types.js";

const aiKnowledgeChunkSchema = new Schema(
  {
    chunkId: { type: String, required: true, unique: true, index: true },
    category: {
      type: String,
      enum: ["workflow", "policy-doc", "curriculum"],
      required: true,
    },
    title: { type: String, required: true },
    content: { type: String, required: true },
    source: { type: String, required: true },
    workflowId: { type: Number, required: false },
    allowedRoles: { type: [String], default: [] },
    keywords: { type: [String], default: [] },
    contentHash: { type: String, required: true },
    embedding: { type: [Number], default: undefined },
    embeddingModel: { type: String, default: undefined },
  },
  { timestamps: true },
);

aiKnowledgeChunkSchema.index({ chunkId: 1, embeddingModel: 1 });

export const AiKnowledgeChunk = mongoose.model("AiKnowledgeChunk", aiKnowledgeChunkSchema);

export interface RagVectorStore {
  syncChunks(chunks: readonly KnowledgeChunk[]): Promise<void>;
  loadEmbeddings(
    chunkIds: readonly string[],
    embeddingModel: string,
  ): Promise<Map<string, number[]>>;
  saveEmbeddings(
    entries: readonly { chunkId: string; embedding: number[] }[],
    embeddingModel: string,
  ): Promise<void>;
}

export function computeChunkHash(chunk: KnowledgeChunk): string {
  return createHash("sha256")
    .update(`${chunk.title}\n${chunk.content}\n${(chunk.allowedRoles ?? []).join(",")}`)
    .digest("hex");
}

function isDbConnected(): boolean {
  return mongoose.connection.readyState === 1;
}

export function createMongoRagVectorStore(): RagVectorStore {
  let synced = false;

  return {
    async syncChunks(chunks: readonly KnowledgeChunk[]): Promise<void> {
      if (synced || !isDbConnected() || chunks.length === 0) return;
      synced = true;

      try {
        const existingDocs = await AiKnowledgeChunk.find(
          { chunkId: { $in: chunks.map((c) => c.id) } },
          { chunkId: 1, contentHash: 1 },
        ).lean();
        const existingHashes = new Map<string, string>(
          existingDocs.map((doc) => [doc.chunkId, doc.contentHash]),
        );

        const operations = [];
        for (const chunk of chunks) {
          const contentHash = computeChunkHash(chunk);
          const previousHash = existingHashes.get(chunk.id);
          if (previousHash === contentHash) continue;

          operations.push({
            updateOne: {
              filter: { chunkId: chunk.id },
              update: {
                $set: {
                  chunkId: chunk.id,
                  category: chunk.category,
                  title: chunk.title,
                  content: chunk.content,
                  source: chunk.source,
                  ...(chunk.workflowId !== undefined ? { workflowId: chunk.workflowId } : {}),
                  allowedRoles: chunk.allowedRoles ?? [],
                  keywords: chunk.keywords,
                  contentHash,
                },
                // Clear stale embedding only when the chunk's content actually changed
                ...(previousHash !== undefined
                  ? { $unset: { embedding: 1 as const, embeddingModel: 1 as const } }
                  : {}),
              },
              upsert: true,
            },
          });
        }

        if (operations.length > 0) {
          await AiKnowledgeChunk.bulkWrite(operations, { ordered: false });
        }
      } catch (error) {
        synced = false;
        console.error("Failed to sync Chronos RAG chunks to MongoDB:", error);
      }
    },

    async loadEmbeddings(
      chunkIds: readonly string[],
      embeddingModel: string,
    ): Promise<Map<string, number[]>> {
      const result = new Map<string, number[]>();
      if (!isDbConnected() || chunkIds.length === 0) return result;

      try {
        const docs = await AiKnowledgeChunk.find(
          {
            chunkId: { $in: chunkIds },
            embeddingModel,
            embedding: { $exists: true, $ne: [] },
          },
          { chunkId: 1, embedding: 1 },
        ).lean();

        for (const doc of docs) {
          if (Array.isArray(doc.embedding) && doc.embedding.length > 0) {
            result.set(doc.chunkId, doc.embedding);
          }
        }
      } catch (error) {
        console.error("Failed to load persisted RAG embeddings from MongoDB:", error);
      }

      return result;
    },

    async saveEmbeddings(
      entries: readonly { chunkId: string; embedding: number[] }[],
      embeddingModel: string,
    ): Promise<void> {
      if (!isDbConnected() || entries.length === 0) return;

      try {
        await AiKnowledgeChunk.bulkWrite(
          entries.map((entry) => ({
            updateOne: {
              filter: { chunkId: entry.chunkId },
              update: {
                $set: {
                  embedding: entry.embedding,
                  embeddingModel,
                },
              },
            },
          })),
          { ordered: false },
        );
      } catch (error) {
        console.error("Failed to save RAG embeddings to MongoDB:", error);
      }
    },
  };
}
