import fs from "node:fs";
import path from "node:path";

import type { ChronosKnowledgeBase, KnowledgeChunk, WorkflowRecord } from "./types.js";

// Resolved from this module, so it works from `src` in development and `dist` in production.
const API_ROOT = path.resolve(import.meta.dirname, "../../../..");
const KNOWLEDGE_DIR = path.join(API_ROOT, "knowledge");
const DOCS_DIR = path.resolve(API_ROOT, "../../docs");

const POLICY_DOC_FILES = [
  "schedules.md",
  "profiles.md",
  "notifications.md",
  "google-calendar.md",
  "authentication.md",
  "ai-assistant.md",
] as const;

const KEYWORD_STOPWORDS = new Set([
  "a",
  "an",
  "and",
  "are",
  "as",
  "at",
  "be",
  "by",
  "for",
  "from",
  "has",
  "have",
  "in",
  "is",
  "it",
  "its",
  "may",
  "must",
  "my",
  "not",
  "of",
  "on",
  "only",
  "or",
  "should",
  "that",
  "the",
  "their",
  "this",
  "to",
  "when",
  "with",
]);

let cachedKnowledgeBase: ChronosKnowledgeBase | null = null;

function extractKeywords(text: string, extras: string[] = []): string[] {
  const tokens = new Set<string>();
  for (const extra of extras) {
    const normalized = extra.trim().toLowerCase();
    if (normalized.length > 0) {
      tokens.add(normalized);
    }
  }

  const words = text.toLowerCase().match(/[a-z0-9]+(?:-[a-z0-9]+)*/g) ?? [];
  for (const word of words) {
    if (word.length < 2 || KEYWORD_STOPWORDS.has(word)) {
      continue;
    }
    tokens.add(word);
  }

  return Array.from(tokens).slice(0, 64);
}

function readKnowledge<T>(fileName: string): T {
  return JSON.parse(fs.readFileSync(path.join(KNOWLEDGE_DIR, fileName), "utf8")) as T;
}

function workflowChunk(workflow: WorkflowRecord): KnowledgeChunk {
  const { id, action, roles, rules } = workflow;
  return {
    id: `workflow-${id}`,
    category: "workflow",
    title: action,
    content: [
      `Workflow: ${action}`,
      `Roles: ${roles.join(", ")}`,
      ...(rules ? [`Academic rules: ${rules}`] : []),
    ].join("\n"),
    source: `knowledge/workflows.json#${id}`,
    workflowId: id,
    allowedRoles: roles,
    keywords: extractKeywords(`${action} ${rules ?? ""}`, roles),
  };
}

function loadCurriculum(): KnowledgeChunk[] {
  return readKnowledge<{ id: string; title: string; content: string }[]>("curriculum.json").map(
    ({ id, title, content }) => ({
      id,
      category: "curriculum",
      title: `Curriculum — ${title}`,
      content,
      source: `knowledge/curriculum.json#${id}`,
      // "CSEN 501" is also searchable as "csen501".
      keywords: extractKeywords(content, [
        "curriculum",
        ...(content.match(/\b[A-Z]{2,5} \d{3,4}\b/g) ?? []).map((code) => code.replace(" ", "")),
      ]),
    }),
  );
}

function loadPolicyDocs(): KnowledgeChunk[] {
  const chunks: KnowledgeChunk[] = [];

  for (const fileName of POLICY_DOC_FILES) {
    const filePath = path.join(DOCS_DIR, fileName);
    if (!fs.existsSync(filePath)) {
      continue;
    }

    const raw = fs.readFileSync(filePath, "utf8").replace(/\r\n/g, "\n").trim();
    if (!raw) {
      continue;
    }

    const slugBase = fileName.replace(/\.md$/i, "");
    const h1Match = /^#\s+(.+)$/m.exec(raw);
    const docTitle = h1Match?.[1]?.trim() ?? slugBase;

    const h2Re = /^##\s+(.+)$/gm;
    const sections: Array<{ heading: string; start: number; end: number }> = [];
    let match: RegExpExecArray | null;
    while ((match = h2Re.exec(raw)) !== null) {
      if (match[1]) {
        sections.push({
          heading: match[1].trim(),
          start: match.index,
          end: match.index + match[0].length,
        });
      }
    }

    if (sections.length === 0) {
      chunks.push({
        id: `doc-${slugBase}-overview`,
        category: "policy-doc",
        title: `${docTitle}`,
        content: raw,
        source: `docs/${fileName}`,
        keywords: extractKeywords(`${docTitle} ${raw}`, [slugBase, "policy"]),
      });
      continue;
    }

    const firstSection = sections[0];
    if (firstSection && firstSection.start > 0) {
      const intro = raw.slice(0, firstSection.start).trim();
      const introWithoutH1 = intro.replace(/^#\s+.+\n*/, "").trim();
      if (introWithoutH1.length >= 40) {
        chunks.push({
          id: `doc-${slugBase}-intro`,
          category: "policy-doc",
          title: `${docTitle} — Overview`,
          content: intro,
          source: `docs/${fileName}`,
          keywords: extractKeywords(`${docTitle} ${intro}`, [slugBase]),
        });
      }
    }

    for (let i = 0; i < sections.length; i += 1) {
      const current = sections[i];
      if (!current) {
        continue;
      }
      const next = sections[i + 1];
      const body = raw.slice(current.end, next ? next.start : raw.length).trim();
      if (!body) {
        continue;
      }

      const headingSlug = current.heading
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "");

      chunks.push({
        id: `doc-${slugBase}-${headingSlug || i + 1}`,
        category: "policy-doc",
        title: `${docTitle} — ${current.heading}`,
        content: `## ${current.heading}\n\n${body}`,
        source: `docs/${fileName}#${headingSlug}`,
        keywords: extractKeywords(`${docTitle} ${current.heading} ${body}`, [slugBase]),
      });
    }
  }

  return chunks;
}

export function loadChronosKnowledgeBase(): ChronosKnowledgeBase {
  if (cachedKnowledgeBase) return cachedKnowledgeBase;

  const workflows = readKnowledge<WorkflowRecord[]>("workflows.json");
  const workflowChunks = new Map(
    workflows.map((workflow) => [workflow.id, workflowChunk(workflow)] as const),
  );

  cachedKnowledgeBase = {
    chunks: [...workflowChunks.values(), ...loadPolicyDocs(), ...loadCurriculum()],
    workflowChunks,
  };
  return cachedKnowledgeBase;
}
