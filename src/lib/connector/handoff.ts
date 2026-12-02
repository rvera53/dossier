import "server-only";

import { fullText } from "@/lib/job-search/find";
import type { FoundPosting } from "@/lib/job-search/search";
import type { MessageKind } from "@/lib/message-draft";
import { storePosting } from "@/lib/postings";
import { prisma } from "@/lib/prisma";
import { recordConnectorUse } from "@/lib/usage-data";

import { PROMPT_NOTE_MAX } from "./claude-chat";
import { connectorSince } from "./oauth";

// Handing work to Claude chat (#221): with the Claude connector on and no AI
// model of Dossier's own, the buttons that need one open a new claude.ai chat
// instead, with a short prompt that names the posting by an id the connector
// can read. The chat runs on the user's own Claude plan, in Anthropic's own
// app; Dossier never sees or keeps anything of the Claude account.

/** A pasted posting waits this long for Claude to read it. */
export const PASTE_DAYS = 14;

export type Handoff = "write" | "score";

/** A new claude.ai chat that starts with `prompt`. Prompts stay short: links over about 2,000 characters break. */
const claudeChatUrl = (prompt: string) => `https://claude.ai/new?q=${encodeURIComponent(prompt)}`;

/** Whether the buttons hand work to Claude: the connector is on and Dossier has no usable model of its own. */
export async function handsOffToClaude(aiUsable: boolean): Promise<boolean> {
  return !aiUsable && (await connectorSince()) !== null;
}

const describe = (title: string, company: string) =>
  [title, company]
    .map((part) => part.trim())
    .filter(Boolean)
    .join(" at ");

/** "How to write it" from New application's review, said in the prompt (local change). */
type WritingChoices = {
  /** The letter's tone, as New application names it, e.g. "Warm". */
  tone: string;
  /** The documents' language; "" for the posting's. */
  language: string;
  /** "Anything I should know?", kept with the application. */
  note: string;
  /** Requirements marked "I don't have this". */
  gaps: readonly string[];
};

/** The longest list of gaps a prompt carries: links over about 2,000 characters break. */
const PROMPT_GAPS_MAX = 200;

type PromptOptions = {
  /** Names one of several profiles (E24-6), for get_profile, save_job_scores and save_application to use; without it they use the first. */
  profile?: string;
  /** A pasted posting: Claude also gives save_job_scores its details, which fill the empty ones (local change). */
  pasted?: boolean;
  writing?: WritingChoices;
};

/** The choices made in "How to write it", as sentences for the prompt. */
function writingLines({ tone, language, note, gaps }: WritingChoices): string {
  const listed = gaps
    .map((gap) => gap.trim())
    .filter(Boolean)
    .join("; ");
  return [
    ` Write the cover letter in a ${tone.toLowerCase()} tone, and both in ${language || "the posting's language"}.`,
    listed && ` I don't have these, so don't claim them: ${listed.slice(0, PROMPT_GAPS_MAX)}.`,
    note.trim() && ` Keep this note with it (as note in save_application): "${note.trim().slice(0, PROMPT_NOTE_MAX)}"`,
  ]
    .filter(Boolean)
    .join("");
}

function promptFor(kind: Handoff, ref: string, about: string, { profile = "", pasted = false, writing }: PromptOptions = {}): string {
  const what = about ? `the job posting ${ref} (${about})` : `the job posting ${ref}`;
  if (kind === "score") {
    const named = profile ? ` "${profile}"` : "";
    const on = profile ? ` (profile "${profile}")` : "";
    return (
      `Using my Dossier connector: score how well ${what} fits my profile${named}. ` +
      `Read it with get_posting and my profile with get_profile${on}, judge each of its requirements by what my profile shows, even in other words, and the other questions save_job_scores asks, and save the answers with save_job_scores${on}` +
      (pasted ? ", with the posting's title, company, place and salary as it says them." : ".")
    );
  }
  const extra = writing ? writingLines(writing) : "";
  if (profile) {
    return (
      `Using my Dossier connector: write a tailored resume and cover letter for ${what} from my profile "${profile}". ` +
      `Read it with get_posting and that profile with get_profile (profile "${profile}"). Use only facts from it and tell me about any gaps.${extra} ` +
      `Show me a short summary and the fit, then save it with save_application (profile "${profile}").`
    );
  }
  return (
    `Using my Dossier connector: write a tailored resume and cover letter for ${what}. ` +
    `Read it with get_posting and my profile with get_profile. Use only facts from my profile and tell me about any gaps.${extra} ` +
    "Show me a short summary and the fit, then save it with save_application."
  );
}

/** For a posting from Find jobs: keeps it with its whole text, and gives the chat to open. */
export async function handOffFoundPosting(posting: FoundPosting, kind: Handoff, options: PromptOptions = {}): Promise<string> {
  const text = posting.complete ? posting.description : await fullText(posting);
  const stored = await storePosting(text ? { ...posting, description: text, complete: true } : posting);
  await recordConnectorUse(`handoff-${kind}`);
  return claudeChatUrl(promptFor(kind, `with posting_id "${stored.id}"`, describe(posting.title, posting.company), { ...options, profile: options.profile?.slice(0, 100) }));
}

/**
 * For a posting pasted into New application: keeps its text for Claude to
 * read, and gives the chat to open. `profile` is the name of the profile
 * chosen there, when there are several.
 */
export async function handOffPastedPosting({ text, url, profile = "" }: { text: string; url: string; profile?: string }, now = new Date()): Promise<string> {
  const paste = await prisma.claudePaste.create({
    data: { text, url, expiresAt: new Date(now.getTime() + PASTE_DAYS * 24 * 60 * 60 * 1000) },
    select: { id: true },
  });
  await recordConnectorUse("handoff-write");
  return claudeChatUrl(promptFor("write", `with paste_id "${paste.id}"`, "", { profile: profile.slice(0, 100) }));
}

/**
 * For "Write the email" on an application's Email tab: the chat to open,
 * where Claude reads the application and saves the email with save_email.
 */
export async function handOffEmail(application: { id: string; title: string; company: string }): Promise<string> {
  await recordConnectorUse("handoff-email");
  const about = describe(application.title, application.company);
  const what = `my application with id "${application.id}"${about ? ` (${about})` : ""}`;
  return claudeChatUrl(
    `Using my Dossier connector: write the email to send ${what} with. ` +
      "Read it with get_application and my profile with get_profile. Keep it short, address it to whoever the posting says to send applications to, " +
      "mention the attached resume and cover letter, and use only facts from my profile. Show it to me, then save it with save_email.",
  );
}

/** What each message asks Claude to write (local change), as Dossier's own model is asked. */
const MESSAGE_ASKS: Record<MessageKind, string> = {
  accept: "an acceptance of the offer: warm and brief, thank them, and confirm the start date and terms the offer gives",
  more: "an answer to the offer that asks politely whether there's room on the pay: keen on the role, grounded in what the posting and offer say and what my profile shows, never threatening or inventing other offers",
  decline: "a polite, warm decline of the offer: thank them for their time and leave the door open, without a long explanation",
  "follow-up": "a short, friendly follow-up asking whether there's news: say when it was sent and for which role, and in one sentence why I fit, with no pressure and no apology",
};

/**
 * For Draft an acceptance, Ask for more, Decline politely and Draft a
 * follow-up (local change): the chat to open, where Claude reads the
 * application with its offer and saves the message with save_message.
 */
export async function handOffMessage(application: { id: string; title: string; company: string }, kind: MessageKind): Promise<string> {
  await recordConnectorUse("handoff-message");
  const about = describe(application.title, application.company);
  const what = `my application with id "${application.id}"${about ? ` (${about})` : ""}`;
  return claudeChatUrl(
    `Using my Dossier connector: write ${MESSAGE_ASKS[kind]}, for ${what}. ` +
      "Read it with get_application and my profile with get_profile. Keep it under 150 words, write it to the person who contacted me, " +
      `and use only facts from my profile, the posting and the offer. Show it to me, then save it with save_message (kind "${kind}").`,
  );
}

/** A pasted posting kept for Claude, or null once it's gone or expired. */
export async function readPastedPosting(id: string, now = new Date()): Promise<{ text: string; url: string } | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const paste = await prisma.claudePaste.findUnique({ where: { id }, select: { text: true, url: true, expiresAt: true } });
  return paste && paste.expiresAt > now ? { text: paste.text, url: paste.url } : null;
}
