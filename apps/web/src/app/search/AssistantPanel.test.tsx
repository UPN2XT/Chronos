// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AssistantPanel } from "./AssistantPanel";
import type { SearchEntry } from "./feature-index";

const sampleEntries: SearchEntry[] = [
  {
    key: "page:/timetable",
    kind: "page",
    title: "Timetable",
    description: "Weekly lectures, tutorials and labs with times and locations.",
    keywords: ["timetable", "schedule"],
    to: "/timetable",
    icon: "calendar",
  },
  {
    key: "page:/schedule",
    kind: "page",
    title: "My schedule",
    description: "Registered courses, credit hours and slot details.",
    keywords: ["courses", "slot change"],
    to: "/schedule",
    icon: "book",
  },
  {
    key: "req:40",
    kind: "task",
    workflowId: 40,
    title: "Request a slot change",
    description: "My schedule",
    keywords: ["slot change"],
    to: "/schedule",
    icon: "book",
  },
];

function createSseResponse(chunks: string[]): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(encoder.encode(chunk));
      }
      controller.close();
    },
  });
  return new Response(stream, {
    status: 200,
    headers: { "Content-Type": "text/event-stream" },
  });
}

function createStatusResponse() {
  return new Response(
    JSON.stringify({
      configured: true,
      provider: "google-gemini",
      model: "gemini-2.5-flash",
      starters: [
        {
          label: "Check my timetable",
          prompt: "Show my weekly timetable for this term.",
        },
        {
          label: "Request a slot change",
          prompt: "Help me request a slot change for CSEN 401.",
        },
      ],
    }),
    { status: 200, headers: { "Content-Type": "application/json" } },
  );
}

function renderPanel({
  initialQuestion = "",
  onBack = vi.fn(),
  onOpen = vi.fn(),
  queryClient = new QueryClient(),
}: {
  initialQuestion?: string;
  onBack?: () => void;
  onOpen?: (entry: SearchEntry) => void;
  queryClient?: QueryClient;
} = {}) {
  return {
    queryClient,
    onBack,
    onOpen,
    ...render(
      <QueryClientProvider client={queryClient}>
        <AssistantPanel
          entries={sampleEntries}
          initialQuestion={initialQuestion}
          onBack={onBack}
          onOpen={onOpen}
        />
      </QueryClientProvider>,
    ),
  };
}

describe("AssistantPanel", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    cleanup();
  });

  it("renders starter prompts when opened empty and streams a reply when clicked", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url === "/api/ai/status") return createStatusResponse();
      if (url === "/api/ai/chat/stream") {
        return createSseResponse([
          `data: ${JSON.stringify({ type: "delta", text: "You have **3 classes** on Sunday." })}\n\n`,
          `data: ${JSON.stringify({
            type: "done",
            reply: "You have **3 classes** on Sunday.",
            conversationId: "507f1f77bcf86cd799439011",
            toolCalls: [],
            suggestedPages: [],
            mutated: false,
          })}\n\n`,
        ]);
      }
      return new Response("Not found", { status: 404 });
    });

    renderPanel({ initialQuestion: "" });

    const starterButton = await screen.findByRole("button", { name: /Check my timetable/i });
    fireEvent.click(starterButton);

    expect(await screen.findByText("3 classes")).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/ai/chat/stream",
      expect.objectContaining({ method: "POST", credentials: "include" }),
    );
  });

  it("streams SSE tool_start, tool_result, chunk-split delta, markdown, and clickable page sources", async () => {
    const onOpen = vi.fn();
    const markdownReply = [
      "Here is your schedule update:",
      "",
      "- **Course**: CSEN 401",
      "- **Status**: Ready",
      "",
      "| Day | Slot |",
      "| --- | --- |",
      "| Sun | 2nd |",
    ].join("\n");

    const deltaFrame = `data: ${JSON.stringify({ type: "delta", text: markdownReply })}\n\n`;
    const splitPoint = Math.floor(deltaFrame.length / 2);

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url === "/api/ai/status") return createStatusResponse();
      if (url === "/api/ai/chat/stream") {
        return createSseResponse([
          `data: ${JSON.stringify({ type: "status", text: "Checking your schedule…" })}\n\n`,
          `data: ${JSON.stringify({
            type: "tool_start",
            callId: "call-1",
            toolName: "get_my_schedule",
            label: "Checking weekly schedule",
          })}\n\n`,
          `data: ${JSON.stringify({
            type: "tool_result",
            callId: "call-1",
            toolName: "get_my_schedule",
            label: "Checked weekly schedule",
            ok: true,
            summary: "Loaded 4 registered courses",
            mutatesData: false,
          })}\n\n`,
          deltaFrame.slice(0, splitPoint),
          deltaFrame.slice(splitPoint),
          `data: ${JSON.stringify({
            type: "done",
            reply: markdownReply,
            conversationId: "507f1f77bcf86cd799439012",
            toolCalls: [
              {
                callId: "call-1",
                toolName: "get_my_schedule",
                label: "Checked weekly schedule",
                ok: true,
                summary: "Loaded 4 registered courses",
                mutatesData: false,
              },
            ],
            suggestedPages: [
              {
                to: "/schedule",
                title: "Request a slot change",
                description: "Open My schedule to manage slot-change requests.",
                workflowId: 40,
              },
            ],
            mutated: false,
          })}\n\n`,
        ]);
      }
      return new Response("Not found", { status: 404 });
    });

    renderPanel({ initialQuestion: "Check my CSEN 401 slot", onOpen });

    expect(await screen.findByText("Checked weekly schedule")).toBeTruthy();
    expect(screen.getByText(/Loaded 4 registered courses/)).toBeTruthy();
    expect(screen.queryByText(/req[-\s]+40/i)).toBeNull();
    expect(screen.getByText("Course").tagName).toBe("STRONG");
    expect(screen.getByText(/:\s*CSEN 401/)).toBeTruthy();
    expect(screen.getByRole("table")).toBeTruthy();

    const sourceButton = screen.getByRole("button", { name: /Request a slot change/i });
    fireEvent.click(sourceButton);
    expect(onOpen).toHaveBeenCalledWith(
      expect.objectContaining({
        to: "/schedule",
        workflowId: 40,
        icon: "book",
      }),
    );
  });

  it("invalidates React Query cache when done reports mutated: true", async () => {
    const queryClient = new QueryClient();
    const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url === "/api/ai/status") return createStatusResponse();
      if (url === "/api/ai/chat/stream") {
        return createSseResponse([
          `data: ${JSON.stringify({
            type: "done",
            reply: "Submitted your slot-change request.",
            conversationId: "507f1f77bcf86cd799439013",
            toolCalls: [],
            suggestedPages: [],
            mutated: true,
          })}\n\n`,
        ]);
      }
      return new Response("Not found", { status: 404 });
    });

    renderPanel({ initialQuestion: "Submit slot change", queryClient });

    expect(await screen.findByText("Submitted your slot-change request.")).toBeTruthy();
    expect(screen.getByText("Updated live Chronos data")).toBeTruthy();
    expect(invalidateSpy).toHaveBeenCalledTimes(1);
  });

  it("recovers from a 503 error when the user clicks Retry", async () => {
    let attempts = 0;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url === "/api/ai/status") return createStatusResponse();
      if (url === "/api/ai/chat/stream") {
        attempts += 1;
        if (attempts === 1) {
          return new Response(JSON.stringify({ message: "GEMINI_API_KEY is not configured." }), {
            status: 503,
            headers: { "Content-Type": "application/json" },
          });
        }
        return createSseResponse([
          `data: ${JSON.stringify({
            type: "done",
            reply: "Recovered successfully.",
            conversationId: null,
            toolCalls: [],
            suggestedPages: [],
            mutated: false,
          })}\n\n`,
        ]);
      }
      return new Response("Not found", { status: 404 });
    });

    renderPanel({ initialQuestion: "Hello AI" });

    expect(await screen.findByText("GEMINI_API_KEY is not configured.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("Recovered successfully.")).toBeTruthy();
    expect(attempts).toBe(2);
  });

  it("aborts an active stream when the user clicks Stop", async () => {
    let capturedSignal: AbortSignal | undefined;

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url === "/api/ai/status") return createStatusResponse();
      if (url === "/api/ai/chat/stream") {
        capturedSignal = init?.signal ?? undefined;
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            reject(new DOMException("Aborted", "AbortError"));
          });
        });
      }
      return new Response("Not found", { status: 404 });
    });

    renderPanel({ initialQuestion: "Long running request" });

    const stopButton = await screen.findByRole("button", { name: "Stop generating" });
    fireEvent.click(stopButton);

    await waitFor(() => {
      expect(capturedSignal?.aborted).toBe(true);
    });
    expect(await screen.findByText("Response stopped.")).toBeTruthy();
  });
});
