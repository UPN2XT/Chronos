import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { fetchMcpTools, type McpTool } from "../../shared/api/ai";
import { Icon } from "../../shared/ui/Icon";
import { QueryState } from "../../shared/ui/QueryState";
import {
  detailLabel,
  fieldInput,
  glassButton,
  glassPanel,
  pageIntro,
  pageSubtitle,
  pageTitle,
} from "../../shared/ui/styles";

/** Plain-language summaries; the server's descriptions are written for models. */
const toolSummaries: Record<string, string> = {
  get_my_profile: "Your name, role and, for students, your academic record.",
  get_my_schedule: "Your current weekly schedule and registered courses.",
  get_my_course_slots: "Lecture, tutorial and lab details for one of your registered courses.",
  list_courses: "Search the course catalogue.",
  list_terms: "Academic terms with their registration and advising dates.",
  list_offerings: "Course offerings for a chosen term.",
};

const examplePrompts: Record<string, string> = {
  get_my_schedule: "What does my week look like, and which day is the lightest?",
  get_my_course_slots: "Where and when are the labs for my registered courses?",
  list_courses: "Which courses in the catalogue cover databases?",
  list_terms: "When do registration and advising open for the next term?",
  list_offerings: "Which courses are offered in the latest term?",
  get_my_profile: "Which Chronos account are you connected to?",
};

function summaryFor(tool: McpTool) {
  return (
    toolSummaries[tool.name] ?? tool.description?.replace(/\s*\([^)]*only\)/g, "").trim() ?? ""
  );
}

function Panel({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className={`${glassPanel} p-5 sm:p-6`} aria-label={title}>
      <h2 className="mb-4 text-base font-semibold text-ink">{title}</h2>
      {children}
    </section>
  );
}

function CopyButton({ text, label }: { text: string; label: string }) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  async function copy() {
    window.clearTimeout(timer.current);
    try {
      await navigator.clipboard.writeText(text);
      setState("copied");
    } catch {
      setState("failed");
    }
    timer.current = window.setTimeout(() => setState("idle"), 2000);
  }

  return (
    <button
      type="button"
      onClick={() => void copy()}
      aria-label={`Copy ${label}`}
      className={`${glassButton} min-h-11 shrink-0 px-3 py-1.5 text-xs`}
    >
      <Icon name={state === "copied" ? "check" : "file"} className="size-4 shrink-0" />
      <span aria-live="polite">
        {state === "copied" ? "Copied" : state === "failed" ? "Copy failed" : "Copy"}
      </span>
    </button>
  );
}

function CodeBlock({ label, code }: { label: string; code: string }) {
  return (
    <figure className="mt-3 min-w-0 overflow-hidden rounded-lg border border-line bg-surface">
      <figcaption className="flex items-center justify-between gap-3 border-b border-line py-1 pr-1 pl-3 text-xs font-medium text-muted">
        {label}
        <CopyButton text={code} label={label} />
      </figcaption>
      <pre className="max-w-full overflow-x-auto overscroll-x-contain p-3 text-[13px] leading-relaxed text-ink">
        <code>{code}</code>
      </pre>
    </figure>
  );
}

function Step({ number, title, children }: { number: number; title: string; children: ReactNode }) {
  return (
    <li className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3">
      <span
        aria-hidden="true"
        className="grid size-7 place-items-center rounded-full bg-wash text-xs font-semibold text-secondary tabular-nums"
      >
        {number}
      </span>
      <h3 className="self-center text-sm font-semibold text-ink">{title}</h3>
      <div className="col-span-2 mt-2 min-w-0 space-y-2 text-sm leading-relaxed text-muted sm:col-span-1 sm:col-start-2 sm:mt-1">
        {children}
      </div>
    </li>
  );
}

/** Accepts a bare cookie value or a pasted `name=value` pair and returns the value. */
export function cookieValueFrom(input: string) {
  const trimmed = input
    .trim()
    .replace(/^cookie:\s*/i, "")
    .replace(/;.*$/, "");
  const match = /session_token=(.*)$/.exec(trimmed);
  return (match ? match[1]! : trimmed).trim();
}

const code = "rounded bg-surface px-1 py-0.5 font-mono text-[13px] text-ink wrap-anywhere";

export function AiAgentsPage() {
  const tools = useQuery({
    queryKey: ["ai", "mcp-tools"],
    queryFn: ({ signal }) => fetchMcpTools(signal),
  });
  const [pasted, setPasted] = useState("");
  const cookieValue = cookieValueFrom(pasted);
  const origin = window.location.origin;
  const endpoint = `${origin}/api/ai/mcp`;
  const cookieName =
    window.location.protocol === "https:"
      ? "__Secure-better-auth.session_token"
      : "better-auth.session_token";
  const cookie = `${cookieName}=${cookieValue || "PASTE_COOKIE_VALUE"}`;
  const claudeCommand = `claude mcp add --transport http chronos ${endpoint} \\\n  --header "Cookie: ${cookie}"`;
  const clientConfig = JSON.stringify(
    { mcpServers: { chronos: { type: "http", url: endpoint, headers: { Cookie: cookie } } } },
    null,
    2,
  );
  const available = new Set((tools.data ?? []).map((tool) => tool.name));
  const prompts = Object.entries(examplePrompts)
    .filter(([name]) => available.has(name))
    .map(([, prompt]) => prompt)
    .slice(0, 3);

  return (
    <div className="mx-auto w-full max-w-[1280px]">
      <div className={pageIntro}>
        <div className="min-w-0">
          <h1 className={pageTitle}>Connect an AI agent</h1>
          <p className={`${pageSubtitle} mt-2`}>
            Let an assistant you already use, such as Claude, read your Chronos information through
            the Model Context Protocol (MCP). It acts with your account’s permissions and cannot
            change anything.
          </p>
        </div>
      </div>

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1.6fr)_minmax(280px,1fr)]">
        <div className="min-w-0">
          <Panel title="Set up the connection">
            <ol className="space-y-6">
              <Step number={1} title="Copy your session cookie">
                <p>
                  In this browser, open developer tools, then Application (Storage in Firefox) ›
                  Cookies › <span className={code}>{origin}</span>. Copy the value of the cookie
                  whose name ends in <span className={code}>session_token</span>.
                </p>
                <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                  Treat this value like your password: anyone who has it can read your Chronos
                  information until the session ends. Signing out ends it.
                </p>
              </Step>
              <Step number={2} title="Add Chronos to your agent">
                <div>
                  <label htmlFor="agent-cookie" className={detailLabel}>
                    Session cookie value
                  </label>
                  <input
                    id="agent-cookie"
                    type="password"
                    autoComplete="off"
                    spellCheck={false}
                    value={pasted}
                    onChange={(event) => setPasted(event.target.value)}
                    aria-describedby="agent-cookie-help"
                    className={fieldInput}
                  />
                  <p id="agent-cookie-help" className="mt-1.5 text-xs text-muted">
                    Paste the value to fill in the settings below. It stays in this browser tab and
                    is not saved. Use HTTPS when the agent connects from another machine.
                  </p>
                </div>
                <CodeBlock label="Claude Code" code={claudeCommand} />
                <CodeBlock label="Other MCP clients (Streamable HTTP)" code={clientConfig} />
              </Step>
              <Step number={3} title="Ask your agent about Chronos">
                {prompts.length > 0 ? (
                  <ul className="space-y-1.5">
                    {prompts.map((prompt) => (
                      <li key={prompt} className="text-ink">
                        “{prompt}”
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p>Ask about anything in the tools listed for your account.</p>
                )}
                <p>
                  If the agent reports an authentication or client registration error, Chronos did
                  not accept the cookie: it is missing its name, incomplete or expired. Copy the
                  current value, fill in the settings again and replace the agent’s Chronos entry.
                </p>
              </Step>
            </ol>
          </Panel>
        </div>

        <div className="min-w-0 space-y-4">
          <Panel title="What your agent can do">
            <QueryState
              variant="compact"
              pending={tools.isPending}
              error={tools.isError}
              retry={() => tools.refetch()}
              pendingMessage="Loading the tools for your account…"
              errorMessage="We couldn’t load the tools for your account."
            />
            {tools.data && (
              <ul className="space-y-3">
                {tools.data.map((tool) => (
                  <li key={tool.name} className="min-w-0">
                    <p className="text-sm font-semibold text-ink">{tool.title ?? tool.name}</p>
                    <p className="mt-0.5 text-xs leading-relaxed text-muted">{summaryFor(tool)}</p>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
          <Panel title="Why connect an agent">
            <ul className="space-y-3 text-sm leading-relaxed text-muted">
              <li>
                <span className="font-semibold text-ink">Work in one conversation.</span> Combine
                your timetable or the course catalogue with your own notes, plans and other tools.
              </li>
              <li>
                <span className="font-semibold text-ink">Use your own model.</span> The agent runs
                on its own AI provider, so it works even when the Chronos assistant is unavailable.
              </li>
              <li>
                <span className="font-semibold text-ink">Read-only and permission-checked.</span>{" "}
                Chronos checks your session and role on every request, and the agent sees only what
                you can see.
              </li>
            </ul>
          </Panel>
        </div>
      </div>
    </div>
  );
}
