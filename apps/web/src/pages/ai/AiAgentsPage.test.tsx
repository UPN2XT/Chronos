// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { AiAgentsPage, cookieValueFrom } from "./AiAgentsPage";

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <AiAgentsPage />
    </QueryClientProvider>,
  );
}

function mockToolsList(response: Response) {
  const fetchMock = vi.fn(async (_input: string, _init?: RequestInit) => response);
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("lists the account's MCP tools and builds connection settings for this origin", async () => {
  const fetchMock = mockToolsList(
    Response.json({
      jsonrpc: "2.0",
      id: 1,
      result: {
        tools: [
          {
            name: "get_my_schedule",
            title: "Get my schedule",
            description: "View the schedule.",
          },
          {
            name: "future_tool",
            title: "Future tool",
            description: "Read something new (Administrator only).",
          },
        ],
      },
    }),
  );
  renderPage();

  await screen.findByText("Get my schedule");
  const tools = screen.getByRole("region", { name: "What your agent can do" });
  expect(
    within(tools).getByText("Your current weekly schedule and registered courses."),
  ).toBeTruthy();
  expect(within(tools).getByText("Read something new.")).toBeTruthy();
  expect(screen.getByText(/What does my week look like/)).toBeTruthy();

  const [url, init] = fetchMock.mock.calls[0]!;
  expect(url).toBe("/api/ai/mcp");
  expect(JSON.parse(String(init?.body))).toMatchObject({ method: "tools/list" });

  const endpoint = `${window.location.origin}/api/ai/mcp`;
  expect(
    screen.getByText(new RegExp(`claude mcp add --transport http chronos ${endpoint}`)),
  ).toBeTruthy();
  expect(screen.getByText(/"url": ".*\/api\/ai\/mcp"/)).toBeTruthy();
});

it("copies a snippet and confirms it", async () => {
  mockToolsList(Response.json({ jsonrpc: "2.0", id: 1, result: { tools: [] } }));
  const writeText = vi.fn(async () => undefined);
  vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
  renderPage();

  fireEvent.click(screen.getByRole("button", { name: "Copy Claude Code" }));
  await waitFor(() =>
    expect(writeText).toHaveBeenCalledWith(expect.stringContaining("claude mcp add")),
  );
  expect(await screen.findByText("Copied")).toBeTruthy();
});

it("shows a retryable error when the tools cannot be loaded", async () => {
  mockToolsList(Response.json({ message: "Authentication required." }, { status: 500 }));
  renderPage();

  expect(await screen.findByText("We couldn’t load the tools for your account.")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
});

it("accepts the cookie value with or without its name", () => {
  expect(cookieValueFrom(" abc.def%3D ")).toBe("abc.def%3D");
  expect(cookieValueFrom("better-auth.session_token=abc.def%3D")).toBe("abc.def%3D");
  expect(cookieValueFrom("__Secure-better-auth.session_token=abc; Path=/")).toBe("abc");
  expect(cookieValueFrom("Cookie: better-auth.session_token=abc")).toBe("abc");
});

it("fills the pasted cookie into the settings with the cookie name", async () => {
  mockToolsList(Response.json({ jsonrpc: "2.0", id: 1, result: { tools: [] } }));
  renderPage();

  fireEvent.change(screen.getByLabelText("Session cookie value"), {
    target: { value: "token.sig%3D" },
  });
  expect(
    screen.getByText(/--header "Cookie: better-auth\.session_token=token\.sig%3D"/),
  ).toBeTruthy();
  expect(screen.queryByText(/PASTE_COOKIE_VALUE/)).toBeNull();
});
