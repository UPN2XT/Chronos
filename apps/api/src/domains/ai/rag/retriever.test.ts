import { describe, expect, it, vi } from "vitest";

import { loadChronosKnowledgeBase } from "./knowledge-base.js";
import {
  ChronosRagRetriever,
  formatRetrievedContext,
  getChronosRagRetriever,
} from "./retriever.js";
import type { RagEmbeddingProvider } from "./types.js";

describe("Chronos RAG knowledge base parser", () => {
  it("loads workflows with their roles, policy docs and curriculum", () => {
    const kb = loadChronosKnowledgeBase();

    expect(kb.workflowChunks.size).toBeGreaterThan(100);
    expect(kb.workflowChunks.get(1)?.allowedRoles).toEqual([
      "normal-student",
      "advising-student",
      "advisor",
      "coordinator",
      "administrator",
    ]);
    expect(kb.workflowChunks.get(10)?.allowedRoles).toEqual(["administrator"]);

    const categories = new Set(kb.chunks.map((chunk) => chunk.category));
    expect(categories).toEqual(new Set(["workflow", "policy-doc", "curriculum"]));
  });
});

describe("ChronosRagRetriever", () => {
  const retriever = getChronosRagRetriever();

  it("looks up a workflow annotated with role permissions", () => {
    const denied = retriever.getWorkflowById(10, "normal-student");
    expect(denied).not.toBeNull();
    expect(denied?.workflowId).toBe(10);
    expect(denied?.permittedForRole).toBe(false);

    const allowed = retriever.getWorkflowById(10, "administrator");
    expect(allowed).not.toBeNull();
    expect(allowed?.workflowId).toBe(10);
    expect(allowed?.permittedForRole).toBe(true);

    expect(retriever.getWorkflowById(9999, "administrator")).toBeNull();
  });

  it("retrieves the feature guide for rooms, halls, events and confirmations", async () => {
    const sourceFor = async (query: string, callerRole: string) =>
      (await retriever.search({ query, callerRole, limit: 6 })).map((chunk) => chunk.source);

    expect(await sourceFor("can I book a room for tomorrow at 10?", "normal-student")).toContain(
      "docs/ai-assistant.md#room-search-and-booking",
    );
    expect(await sourceFor("request a lecture hall for my club", "normal-student")).toContain(
      "docs/ai-assistant.md#lecture-hall-requests",
    );
    expect(
      await sourceFor("what happens to bookings when a room closure is created", "coordinator"),
    ).toContain("docs/ai-assistant.md#staff-reservation-oversight-and-closures");
    expect(await sourceFor("why do I need to confirm actions?", "advisor")).toContain(
      "docs/ai-assistant.md#confirming-assistant-actions",
    );
  });

  it("retrieves the Academic insights and recommendations guide for trends, staleness, and recommendations", async () => {
    const insightsSource = "docs/ai-assistant.md#academic-insights-and-recommendations";
    const sourceFor = async (query: string, callerRole: string) =>
      (await retriever.search({ query, callerRole, limit: 6 })).map((chunk) => chunk.source);

    expect(await sourceFor("how do academic insights and analytics work?", "advisor")).toContain(
      insightsSource,
    );
    expect(await sourceFor("show me gpa trend and probation trend rules", "coordinator")).toContain(
      insightsSource,
    );
    expect(
      await sourceFor("when do I get my semester recommendation notification?", "normal-student"),
    ).toContain(insightsSource);
    expect(
      await sourceFor("what does out of date mean on cached insights?", "administrator"),
    ).toContain(insightsSource);
    expect(
      await sourceFor(
        "how do I regenerate stale AI recommendations for at-risk students?",
        "advisor",
      ),
    ).toContain(insightsSource);

    // A student asking about staff insights only learns that it is staff-only and sees no student data.
    const studentChunks = await retriever.search({
      query: "can I open the academic insights page for staff trends?",
      callerRole: "normal-student",
      limit: 6,
    });
    const guideChunk = studentChunks.find((c) => c.source === insightsSource);
    expect(guideChunk).toBeDefined();
    expect(guideChunk?.content).toMatch(/cannot open the \*\*Academic\s+insights\*\* page/i);
    expect(guideChunk?.content).not.toMatch(/\b\d{2}-\d{4,6}\b/);
  });

  it("retrieves relevant workflows for natural-language Chronos queries", async () => {
    const swapResults = await retriever.search({
      query: "how do I swap my group?",
      callerRole: "normal-student",
      limit: 6,
    });
    expect(swapResults.some((c) => /group.*swap|swap.*group/i.test(c.content))).toBe(true);

    const refundResults = await retriever.search({
      query: "extra credit hours refund",
      callerRole: "advising-student",
      limit: 6,
    });
    expect(
      refundResults.some(
        (c) =>
          /extra.*hour|extra.*credit/i.test(c.content) && /refund|wallet|fee|pay/i.test(c.content),
      ),
    ).toBe(true);

    const probationResults = await retriever.search({
      query: "probation warning email",
      callerRole: "advisor",
      limit: 6,
    });
    expect(probationResults.some((c) => /probation/i.test(c.content))).toBe(true);

    const graduationResults = await retriever.search({
      query: "graduation plan exit exam",
      callerRole: "advising-student",
      limit: 6,
    });
    expect(
      graduationResults.some(
        (c) => /graduation\s+plan/i.test(c.content) || /exit\s+exam/i.test(c.content),
      ),
    ).toBe(true);
  });

  it("filters out curriculum chunks when includeCurriculum is false", async () => {
    const results = await retriever.search({
      query: "CSEN 102 Introduction to Computer Science",
      includeCurriculum: false,
      limit: 6,
    });
    expect(results.every((c) => c.category !== "curriculum")).toBe(true);

    const withCurriculum = await retriever.search({
      query: "CSEN 102 Introduction to Computer Science",
      includeCurriculum: true,
      limit: 6,
    });
    expect(withCurriculum.some((c) => c.category === "curriculum")).toBe(true);
  });

  it("supports optional semantic embedding boost with lazy caching and graceful fallback", async () => {
    const embedBatch = vi.fn(async (texts: string[]) =>
      texts.map((text) => (/swap/i.test(text) ? [1, 0, 0] : [0, 1, 0])),
    );
    const provider: RagEmbeddingProvider = { embedBatch };
    const semanticRetriever = new ChronosRagRetriever(loadChronosKnowledgeBase(), provider);

    const first = await semanticRetriever.search({
      query: "swap group",
      callerRole: "normal-student",
      limit: 5,
    });
    expect(first.length).toBeGreaterThan(0);
    expect(embedBatch).toHaveBeenCalledTimes(1);
    const firstBatchSize = embedBatch.mock.calls[0]?.[0]?.length ?? 0;

    // Second identical search should only embed the query (chunks are cached)
    await semanticRetriever.search({
      query: "swap group",
      callerRole: "normal-student",
      limit: 5,
    });
    expect(embedBatch).toHaveBeenCalledTimes(2);
    const secondBatchSize = embedBatch.mock.calls[1]?.[0]?.length ?? 0;
    expect(secondBatchSize).toBeLessThan(firstBatchSize);
    expect(secondBatchSize).toBe(1);

    // Graceful fallback when provider returns null
    const nullRetriever = new ChronosRagRetriever(loadChronosKnowledgeBase(), {
      embedBatch: async () => null,
    });
    const fallbackResults = await nullRetriever.search({
      query: "probation warning email",
      limit: 4,
    });
    expect(fallbackResults.length).toBeGreaterThan(0);
  });

  it("formats retrieved context with explicit role permission annotations", () => {
    const signIn = retriever.getWorkflowById(1, "normal-student");
    const activation = retriever.getWorkflowById(10, "normal-student");
    expect(signIn).not.toBeNull();
    expect(activation).not.toBeNull();

    const formatted = formatRetrievedContext([signIn!, activation!], "normal-student");
    expect(formatted).toContain("PERMITTED for normal-student");
    expect(formatted).toContain("RESTRICTED for normal-student");
    expect(formatted).toContain("Log in using");
    expect(formatted).toContain("Activate or deactivate a user account");
  });
});
