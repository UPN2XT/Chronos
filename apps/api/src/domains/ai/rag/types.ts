export type KnowledgeCategory = "workflow" | "policy-doc" | "curriculum";

export type WorkflowRecord = {
  id: number;
  action: string;
  roles: string[];
  rules?: string;
};

export type KnowledgeChunk = {
  id: string;
  category: KnowledgeCategory;
  title: string;
  content: string;
  source: string;
  workflowId?: number;
  allowedRoles?: string[];
  keywords: string[];
};

export type RetrievedChunk = KnowledgeChunk & {
  score: number;
  permittedForRole?: boolean;
};

export type RagSearchOptions = {
  query: string;
  callerRole?: string;
  limit?: number;
  includeCurriculum?: boolean;
};

export type RagEmbeddingProvider = {
  embedBatch: (texts: string[]) => Promise<number[][] | null>;
};

export type ChronosKnowledgeBase = {
  chunks: KnowledgeChunk[];
  workflowChunks: Map<number, KnowledgeChunk>;
};
