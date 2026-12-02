import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

import { sweepFinishedJobs } from "@/lib/jobs/retention";
import { saveSettings } from "@/lib/settings-data";
import { createTestClient, resetDatabase } from "@/test/db";

import { PROMPT_NOTE_MAX } from "./claude-chat";
import { handOffEmail, handOffFoundPosting, handOffMessage, handOffPastedPosting, handsOffToClaude, PASTE_DAYS, readPastedPosting } from "./handoff";

const db = vi.hoisted(() => ({ client: undefined as ReturnType<typeof createTestClient> | undefined }));
vi.mock("@/lib/prisma", async () => {
  const { createTestClient } = await import("@/test/db");
  db.client = createTestClient();
  return { prisma: db.client };
});
vi.mock("@/lib/job-search/find", () => ({ fullText: vi.fn(async () => "The whole text") }));
vi.mock("@/lib/jobs/zip-pdfs", () => ({ removeOldZips: async () => {} }));

const prisma = () => db.client!;
const promptOf = (url: string) => new URL(url).searchParams.get("q")!;
const DAY = 24 * 60 * 60 * 1000;

beforeEach(() => resetDatabase(prisma()));
afterAll(() => prisma().$disconnect());

describe("handing work to Claude chat (#221)", () => {
  it("only happens with the connector on and no AI model of Dossier's own", async () => {
    expect(await handsOffToClaude(false)).toBe(false);
    await saveSettings({ connectorEnabledAt: "2026-10-23T09:00:00.000Z" });
    expect(await handsOffToClaude(false)).toBe(true);
    expect(await handsOffToClaude(true)).toBe(false);
  });

  it("names a Find jobs posting by its id, kept with its whole text, for the connector's tools", async () => {
    const posting = {
      source: "JSEARCH",
      externalId: "j1",
      title: "Product Designer",
      company: "Acme",
      place: "Berlin",
      remote: null,
      salary: "",
      postedAt: null,
      url: "",
      via: "",
      description: "Figma",
      complete: false,
    } as const;
    const write = await handOffFoundPosting(posting, "write");
    const stored = await prisma().posting.findFirstOrThrow({ where: { externalId: "j1" } });
    expect(stored).toMatchObject({ description: "The whole text", complete: true });
    expect(write).toMatch(/^https:\/\/claude\.ai\/new\?q=/);
    expect(promptOf(write)).toContain(`posting_id "${stored.id}" (Product Designer at Acme)`);
    expect(promptOf(write)).toContain("save_application");
    expect(promptOf(await handOffFoundPosting(posting, "score"))).toContain("save_job_scores");
    expect(write.length).toBeLessThan(2000);
  });

  it("keeps a pasted posting for Claude for 14 days, however long, then the sweep deletes it", async () => {
    const text = "Senior Product Designer. ".repeat(500);
    const now = new Date("2026-10-23T09:00:00Z");
    const url = await handOffPastedPosting({ text, url: "https://jobs.example/1" }, now);
    const id = /paste_id "([^"]+)"/.exec(promptOf(url))![1];
    expect(url.length).toBeLessThan(2000);
    expect(await readPastedPosting(id, now)).toEqual({ text, url: "https://jobs.example/1" });
    expect(await readPastedPosting("../nope", now)).toBeNull();

    // One of several profiles chosen in New application (E24-6) is named for get_profile and save_application.
    const backend = promptOf(await handOffPastedPosting({ text, url: "", profile: "Backend" }, now));
    expect(backend).toContain('get_profile (profile "Backend")');
    expect(backend).toContain('save_application (profile "Backend")');
    expect(promptOf(url)).not.toContain("profile \"");

    const later = new Date(now.getTime() + PASTE_DAYS * DAY + 1);
    expect(await readPastedPosting(id, later)).toBeNull();
    await sweepFinishedJobs(later, 24);
    expect(await prisma().claudePaste.count()).toBe(0);
  });

  it("names the profile and asks for a pasted posting's details when Claude scores it (local change)", async () => {
    const posting = { source: "PASTED", externalId: "x1", title: "", company: "", place: "", remote: null, salary: "", postedAt: null, url: "", via: "", description: "Mac Admin at Acme.", complete: true };
    const score = promptOf(await handOffFoundPosting(posting, "score", { profile: "Backend", pasted: true }));
    expect(score).toContain('fits my profile "Backend"');
    expect(score).toContain('get_profile (profile "Backend")');
    expect(score).toContain('save_job_scores (profile "Backend"), with the posting\'s title, company, place and salary as it says them.');
    expect(score).not.toContain("save_application");
    const plain = promptOf(await handOffFoundPosting(posting, "score"));
    expect(plain).toContain("fits my profile. ");
    expect(plain).not.toContain("title, company");
  });

  it("says how to write it, from New application's review, in the prompt (local change)", async () => {
    const posting = { source: "PASTED", externalId: "x2", title: "Mac Admin", company: "Acme", place: "", remote: null, salary: "", postedAt: null, url: "", via: "", description: "Mac Admin at Acme.", complete: true };
    const note = "Estoy en Querétaro. ".repeat(40);
    const url = await handOffFoundPosting(posting, "write", { writing: { tone: "Warm", language: "Spanish", note, gaps: ["Kubernetes", " ", "Ruby"] } });
    const prompt = promptOf(url);
    expect(prompt).toContain("(Mac Admin at Acme)");
    expect(prompt).toContain("Write the cover letter in a warm tone, and both in Spanish.");
    expect(prompt).toContain("I don't have these, so don't claim them: Kubernetes; Ruby.");
    // The note is cut so the link still works.
    expect(prompt).toContain(`(as note in save_application): "${note.trim().slice(0, PROMPT_NOTE_MAX)}"`);
    expect(url.length).toBeLessThan(2000 * 3);
    expect(prompt.length).toBeLessThan(2000);
    expect(prompt).toContain("save_application.");
    const posting2 = promptOf(await handOffFoundPosting(posting, "write", { writing: { tone: "Formal", language: "", note: "", gaps: [] } }));
    expect(posting2).toContain("and both in the posting's language.");
    expect(posting2).not.toContain("note");
    expect(posting2).not.toContain("don't claim");
  });

  it("counts each prompt it makes for the Usage screen (local change)", async () => {
    await handOffPastedPosting({ text: "Mac Admin", url: "" });
    const rows = await prisma().connectorUsage.findMany({ orderBy: { createdAt: "asc" } });
    expect(rows.map(({ tool }) => tool)).toEqual(["handoff-write"]);
  });

  it("names an application by its id for writing its email, and counts the prompt (local change)", async () => {
    const prompt = promptOf(await handOffEmail({ id: "app-1", title: "Mac Admin", company: "Acme" }));
    expect(prompt).toContain('my application with id "app-1" (Mac Admin at Acme)');
    expect(prompt).toContain("get_application");
    expect(prompt).toContain("save_email");
    expect(promptOf(await handOffEmail({ id: "app-2", title: "", company: "" }))).toContain('id "app-2" with.');
    const rows = await prisma().connectorUsage.findMany();
    expect(rows.map(({ tool }) => tool)).toEqual(["handoff-email", "handoff-email"]);
  });

  it("asks for each answer to the offer by its kind, for save_message, and counts the prompt (local change)", async () => {
    const accept = promptOf(await handOffMessage({ id: "app-1", title: "Mac Admin", company: "Acme" }, "accept"));
    expect(accept).toContain("an acceptance of the offer");
    expect(accept).toContain('my application with id "app-1" (Mac Admin at Acme)');
    expect(accept).toContain("get_application");
    expect(accept).toContain('save_message (kind "accept")');
    expect(promptOf(await handOffMessage({ id: "app-1", title: "", company: "" }, "more"))).toContain("room on the pay");
    expect(promptOf(await handOffMessage({ id: "app-1", title: "", company: "" }, "decline"))).toContain('kind "decline"');
    const rows = await prisma().connectorUsage.findMany();
    expect(rows.map(({ tool }) => tool)).toEqual(["handoff-message", "handoff-message", "handoff-message"]);
  });
});
