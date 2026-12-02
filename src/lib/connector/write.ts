import "server-only";

import { z } from "zod";

import { Prisma } from "@/generated/prisma/client";
import { ApplicationStatus, DocumentKind, VersionCause, type Tone } from "@/generated/prisma/enums";
import { guardSources, guardUnits, type FactSources } from "@/lib/ai/fact-guard";
import { resumeUnits } from "@/lib/ai/tasks/tailor-resume";
import { withoutFrame } from "@/lib/ai/tasks/write-cover-letter";
import { createApplicationFromDocuments } from "@/lib/application-create";
import { extractedOf, SIGN_OFF_UNIT, trimmedSchema, unitsSchema, type Extracted, type Match, type Trimmed, type Unit } from "@/lib/application-data";
import { emailParts, emailUnits } from "@/lib/application-email";
import { documentLabels } from "@/lib/document-labels";
import { updateDocuments } from "@/lib/document-units";
import { saveVersion } from "@/lib/document-versions";
import { FRAME_LABELS, isFrameUnit, withFrame, type Frame } from "@/lib/letter-frame";
import { MESSAGE_KINDS, type MessageDraft } from "@/lib/message-draft";
import { prisma } from "@/lib/prisma";
import { loadFactTexts, loadProfile } from "@/lib/profile-data";
import { loadProfileSettings } from "@/lib/profiles";
import { sectionLayoutSchema, withoutSectionsOff } from "@/lib/resume-sections";
import { loadSettings } from "@/lib/settings-data";
import { startupAddress } from "@/lib/startups/types";
import { TONES } from "@/lib/tones";
import { CLAUDE_CHAT } from "./claude-chat";

// An application written in Claude chat and saved through the connector
// (#221, save_application): Claude reads the profile and the posting, writes
// the tailored resume and cover letter itself, and Dossier keeps them as a
// Draft application, as if it had written them. So Dossier needs no AI model
// of its own for this. The parts are checked like the AI's: roles, projects
// and degrees must be the profile's, skills its own skills, certifications,
// publications and custom sections come from the profile word for word, and with "Never invent experience" on,
// names and numbers the profile and posting don't back are marked "check this".
// A Draft saved this way can be revised the same way (public issue 116,
// update_application), rather than saved again as a second application.

/** Shown as what wrote the documents, where Dossier would show a prompt version. */
export const WRITTEN_IN_CLAUDE = CLAUDE_CHAT;

export const writtenResumeSchema = z.object({
  summary: z.string().max(2000).describe("2–3 sentences about the candidate as this job would see them"),
  roles: z
    .array(z.object({ id: z.string(), bullets: z.array(z.string().max(400)).max(8) }))
    .describe("Every role from get_profile by its id, with 2–5 tailored bullets; a role left out keeps its own bullets"),
  projects: z.array(z.object({ id: z.string(), bullets: z.array(z.string().max(400)).max(6) })).default([]),
  skills: z.array(z.string().max(100)).describe("The profile's own skills, most relevant first; others are dropped"),
  education: z.array(z.object({ id: z.string(), notes: z.string().max(600) })).default([]),
});

export const writtenLetterSchema = z.object({
  recipient: z.string().max(400).default("").describe("Address block, one line per line, e.g. 'Acme · Hiring team\\nBerlin'"),
  greeting: z.string().max(200).default("").describe("e.g. 'Dear Acme team,'"),
  paragraphs: z
    .array(z.object({ label: z.string().max(60).default(""), text: z.string().min(1).max(3000) }))
    .min(1)
    .max(6)
    .describe("3–4 paragraphs, about 200–300 words together, without greeting, sign-off or name"),
  sign_off: z.string().max(60).default("").describe("e.g. 'Warm regards,'; empty uses the tone's own"),
});

export const writtenDetailsSchema = z.object({
  company: z.string().max(300),
  role: z.string().max(300),
  title: z.string().max(500).optional(),
  location: z.string().max(300).default(""),
  mode: z.string().max(100).default("").describe("e.g. Remote, Hybrid, On-site"),
  salary: z.string().max(200).default(""),
  deadline: z.iso.date().nullable().default(null),
  language: z.string().max(60).default("English").describe("The language the documents are written in"),
});

export const writtenMatchSchema = z
  .array(
    z.object({
      requirement: z.string().max(300),
      result: z.enum(["covered", "partial", "gap"]),
      note: z.string().max(300).nullable().default(null),
    }),
  )
  .max(30)
  .default([]);

export type WrittenApplication = {
  /** The profile it was written from (E24-6); the first when it's missing. */
  profileId?: string;
  posting: string;
  postingUrl: string;
  postingId: string | null;
  details: z.output<typeof writtenDetailsSchema>;
  resume: z.output<typeof writtenResumeSchema>;
  letter: z.output<typeof writtenLetterSchema>;
  match: z.output<typeof writtenMatchSchema>;
  note: string;
};

/** The cover letter's parts, as the AI's are made (src/lib/ai/tasks/write-cover-letter.ts). */
function letterUnits(letter: z.output<typeof writtenLetterSchema>, signOff: string): Unit[] {
  const tidy = (text: string) =>
    text
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean)
      .join("\n");
  return unitsSchema.parse([
    ...(letter.recipient.trim() ? [{ id: "recipient", label: FRAME_LABELS.recipient, text: tidy(letter.recipient) }] : []),
    ...(letter.greeting.trim() ? [{ id: "greeting", label: FRAME_LABELS.greeting, text: letter.greeting.trim() }] : []),
    ...withoutFrame(letter.paragraphs, signOff)
      .filter((paragraph) => paragraph.text.trim())
      .map((paragraph, index) => ({ id: `paragraph:${index + 1}`, label: paragraph.label.trim() || `Paragraph ${index + 1}`, text: paragraph.text.trim() })),
    { id: SIGN_OFF_UNIT, label: "Sign-off", text: signOff },
  ]);
}

/** The tone's sign-off for a letter in English or without its own, else the letter's. */
function signOffFor(letter: z.output<typeof writtenLetterSchema>, tone: Tone, language: string): string {
  const english = /^english$/i.test(language.trim() || "English");
  return english || !letter.sign_off.trim() ? TONES[tone].signOff : letter.sign_off.trim();
}

/** The units with names and numbers `sources` don't back marked; the recipient and greeting aren't claims about the candidate. */
function checked(units: Unit[], sources: FactSources): Unit[] {
  return guardUnits(units, sources).map((unit) => (isFrameUnit(unit.id) ? units.find((entry) => entry.id === unit.id)! : unit));
}

const unverifiedOf = (units: Unit[]) => units.filter((unit) => unit.unverified?.length).map((unit) => ({ part: unit.label, items: unit.unverified! }));

const matchOf = (items: z.output<typeof writtenMatchSchema>): Match => ({
  items: items.map((item) => ({ requirement: item.requirement, result: item.result, skill: null, experienceIds: [], note: item.note })),
});

/** Saves an application Claude wrote; returns its id and the parts marked "check this". */
export async function saveWrittenApplication(input: WrittenApplication): Promise<{ applicationId: string; unverified: { part: string; items: string[] }[] }> {
  const [fullProfile, settings, own] = await Promise.all([loadProfile(input.profileId), loadSettings(), loadProfileSettings(input.profileId)]);
  // A section that's off on the base resume isn't on it (#297).
  const profile = withoutSectionsOff(fullProfile, own.resumeSections);
  const { details } = input;
  const extracted: Extracted = {
    title: details.title?.trim() || null,
    company: details.company.trim() || null,
    role: details.role.trim() || null,
    location: details.location.trim() || null,
    mode: details.mode.trim() || null,
    salary: details.salary.trim() || null,
    deadline: details.deadline,
    requirements: input.match.map((item) => ({ text: item.requirement, kind: "other", skill: null, years: null, language: null })),
    asksForReferences: false,
    language: details.language.trim() || null,
  };
  const match = matchOf(input.match);

  const tone = settings.defaultTone;
  let resume = resumeUnits(profile, input.resume, documentLabels(details.language));
  let letter = letterUnits(input.letter, signOffFor(input.letter, tone, details.language));
  if (settings.strict) {
    const facts = input.note.trim() ? [input.note.trim()] : [];
    const sources = guardSources(profile, extracted, input.posting, facts);
    resume = checked(resume, sources);
    letter = checked(letter, sources);
  }

  const applicationId = await createApplicationFromDocuments({
    reading: { posting: input.posting, extracted, extractedWith: WRITTEN_IN_CLAUDE, matchedWith: WRITTEN_IN_CLAUDE },
    documents: { resume, resumeWith: WRITTEN_IN_CLAUDE, letter, letterWith: WRITTEN_IN_CLAUDE },
    match,
    details: {
      title: details.title?.trim() || [details.role, details.company].filter((part) => part.trim()).join(" · "),
      company: details.company.trim(),
      role: details.role.trim(),
      location: details.location.trim(),
      mode: details.mode.trim(),
      salary: details.salary.trim(),
      deadline: details.deadline ?? "",
    },
    postingUrl: input.postingUrl,
    tone,
    note: input.note,
    claim: { kind: "connector", postingId: input.postingId },
    profileId: input.profileId,
  });
  return { applicationId, unverified: unverifiedOf([...resume, ...letter]) };
}

export type WrittenRevision = {
  resume?: z.output<typeof writtenResumeSchema>;
  letter?: z.output<typeof writtenLetterSchema>;
  match?: z.output<typeof writtenMatchSchema>;
  /** What the user asked to change, for the documents' version history. */
  change: string;
};

/**
 * Replaces the resume, the cover letter or the match of a Draft, checked as
 * saveWrittenApplication checks them. A sent application keeps the resume it
 * was sent with (#299), so only a Draft changes. Each changed document gets a
 * version, as a change from the refine chat does.
 */
export async function reviseWrittenApplication(
  applicationId: string,
  revision: WrittenRevision,
): Promise<{ error: string } | { unverified: { part: string; items: string[] }[] }> {
  const application = await prisma.application.findUnique({
    where: { id: applicationId, awaitingReview: false },
    select: {
      status: true,
      tone: true,
      language: true,
      sections: true,
      postingText: true,
      extracted: true,
      title: true,
      company: true,
      role: true,
      location: true,
      mode: true,
      salary: true,
      profileId: true,
      documents: { select: { kind: true } },
    },
  });
  if (!application) return { error: "That application no longer exists." };
  if (application.status !== ApplicationStatus.DRAFT) return { error: "Only a Draft can be changed: this application was sent, and keeps what it was sent with." };
  const has = (kind: DocumentKind) => application.documents.some((document) => document.kind === kind);
  if (revision.resume && !has(DocumentKind.RESUME)) return { error: "This application has no tailored resume. The user can write one from the application in Dossier." };
  if (revision.letter && !has(DocumentKind.COVER_LETTER)) return { error: "This application has no cover letter. The user can write one from the application in Dossier." };

  // The application's own profile (E24), with its own sections when it has them, or its base resume's (#297).
  const [fullProfile, settings, own, facts] = await Promise.all([
    loadProfile(application.profileId),
    loadSettings(),
    loadProfileSettings(application.profileId),
    loadFactTexts(applicationId),
  ]);
  const sections = sectionLayoutSchema.safeParse(application.sections);
  const profile = withoutSectionsOff(fullProfile, sections.success ? sections.data : own.resumeSections);
  const language = application.language || "English";
  let resume = revision.resume ? resumeUnits(profile, revision.resume, documentLabels(language)) : null;
  let letter = revision.letter ? letterUnits(revision.letter, signOffFor(revision.letter, application.tone, language)) : null;
  if (settings.strict) {
    const sources = guardSources(profile, extractedOf(application), application.postingText, facts);
    if (resume) resume = checked(resume, sources);
    if (letter) letter = checked(letter, sources);
  }

  let leftOut: Trimmed | null = null;
  await updateDocuments(
    applicationId,
    async (documents, tx) => {
      if (resume) {
        // What's left out stays out (#217). The revision holds every part of the profile, so the parts
        // left out come off it again, and Put back brings the revised part rather than the old one.
        const row = await tx.document.findUniqueOrThrow({
          where: { applicationId_kind: { applicationId, kind: DocumentKind.RESUME } },
          select: { trimmed: true },
        });
        const trimmed = trimmedSchema.safeParse(row.trimmed);
        const cuts = trimmed.success ? trimmed.data : [];
        const units = resume;
        const out = new Set(cuts.flatMap((cut) => (cut.kind === "unit" ? [cut.unit.id] : [])));
        // Bullets taken off to fit the page that the revision has again are no longer left out, as after restoring a version.
        leftOut = cuts.flatMap((cut): Trimmed => {
          if (cut.kind === "bullets") return cut.lines.every((line) => units.find((unit) => unit.id === cut.unitId)?.text.includes(line)) ? [] : [cut];
          const revised = units.find((unit) => unit.id === cut.unit.id);
          return [revised ? { ...cut, unit: revised } : cut];
        });
        if (cuts.length === 0) leftOut = null;
        documents.RESUME = units.filter((unit) => !out.has(unit.id));
      }
      if (letter && documents.COVER_LETTER) {
        // The sender, date and signature stay, and the recipient and greeting when none was written.
        const frame: Partial<Frame> = Object.fromEntries(documents.COVER_LETTER.filter((unit) => isFrameUnit(unit.id)).map((unit) => [unit.id, unit.text]));
        documents.COVER_LETTER = withFrame(letter, frame);
      }
      if (revision.match) await tx.application.update({ where: { id: applicationId }, data: { match: matchOf(revision.match), matchedWith: WRITTEN_IN_CLAUDE } });
    },
    { version: { cause: VersionCause.REFINED, detail: revision.change } },
  );
  // Written after the document itself: updateDocuments checks it wasn't changed meanwhile.
  const cuts = leftOut as Trimmed | null;
  if (cuts) {
    await prisma.document.update({ where: { applicationId_kind: { applicationId, kind: DocumentKind.RESUME } }, data: { trimmed: cuts.length > 0 ? cuts : Prisma.DbNull } });
  }
  return { unverified: unverifiedOf([...(resume ?? []), ...(letter ?? [])]) };
}

/** The email Claude writes to send an application with (save_email): the subject and message, and the recipient when the posting gives one. */
export const writtenEmailSchema = z.object({
  to: z.string().trim().max(500).default("").describe("Who to send it to, as the posting gives it, e.g. 'jobs@acme.com'; empty when it gives no address. One the user typed in stays."),
  subject: z.string().trim().min(1).max(300),
  body: z.string().trim().min(1).max(5000).describe("The message, with greeting and sign-off, as plain text with line breaks; no contact details beyond the name"),
});

/**
 * Saves the email Claude wrote for an application (its Email tab), as
 * Dossier's own "Write the email" does: the first one is created, a later
 * one replaces it with a version of its own. A recipient the user typed in
 * stays when Claude gives none, and an application from Startups gets the
 * address the startup publishes. With "Never invent experience" on, names
 * and numbers the profile and posting don't back are marked "check this".
 */
export async function saveWrittenEmail(
  applicationId: string,
  email: z.output<typeof writtenEmailSchema>,
): Promise<{ error: string } | { unverified: { part: string; items: string[] }[]; rewrote: boolean }> {
  const application = await prisma.application.findUnique({
    where: { id: applicationId, awaitingReview: false },
    select: {
      status: true,
      postingText: true,
      extracted: true,
      title: true,
      company: true,
      role: true,
      location: true,
      mode: true,
      salary: true,
      language: true,
      profileId: true,
      startup: { select: { emails: true } },
    },
  });
  if (!application) return { error: "That application no longer exists." };
  if (application.status !== ApplicationStatus.DRAFT) return { error: "Only a Draft's email can be written: this application was sent already." };

  const [settings, profile, facts] = await Promise.all([loadSettings(), loadProfile(application.profileId), loadFactTexts(applicationId)]);
  const written = (to: string): Unit[] => {
    const units = emailUnits({ to: to || startupAddress(application.startup?.emails), subject: email.subject, body: email.body });
    if (!settings.strict) return units;
    const sources = guardSources(profile, extractedOf(application), application.postingText, facts);
    // The recipient is an address, not a claim about the candidate.
    return guardUnits(units, sources).map((unit) => (unit.id === "to" ? units.find((entry) => entry.id === "to")! : unit));
  };

  try {
    const units = written(email.to);
    await prisma.$transaction(async (tx) => {
      const document = await tx.document.create({ data: { applicationId, kind: DocumentKind.EMAIL, units, writtenWith: WRITTEN_IN_CLAUDE } });
      await saveVersion(tx, document.id, units, { cause: VersionCause.WRITTEN });
    });
    return { unverified: unverifiedOf(units), rewrote: false };
  } catch (error) {
    // There is one already: write over it.
    if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002")) throw error;
  }

  const units = await updateDocuments(
    applicationId,
    async (documents) => {
      const kept = emailParts(documents[DocumentKind.EMAIL] ?? []).to;
      const next = written(email.to || kept);
      documents[DocumentKind.EMAIL] = next;
      return next;
    },
    { version: { cause: VersionCause.WRITTEN } },
  );
  await prisma.document.updateMany({ where: { applicationId, kind: DocumentKind.EMAIL }, data: { writtenWith: WRITTEN_IN_CLAUDE } });
  return { unverified: unverifiedOf(units), rewrote: true };
}

/** A message Claude writes about an application (save_message): an answer to the offer, or a follow-up. */
export const writtenMessageSchema = z.object({
  kind: z.enum(MESSAGE_KINDS).describe("accept, more (ask for more) or decline answer the offer; follow-up asks for news on a quiet application"),
  to: z.string().trim().max(500).default("").describe("Who to send it to, when the application or posting gives an address; empty otherwise, and the application email's recipient is kept"),
  subject: z.string().trim().min(1).max(300),
  body: z.string().trim().min(1).max(5000).describe("The message, with greeting and sign-off, as plain text with line breaks; no contact details beyond the name"),
});

/**
 * Saves the message Claude wrote for an application (local change), as
 * Dossier's own Draft an acceptance, Ask for more, Decline politely and
 * Draft a follow-up do: kept on the application over any draft before it,
 * and never sent. An answer to the offer needs the application at Offer.
 */
export async function saveWrittenMessage(applicationId: string, message: z.output<typeof writtenMessageSchema>): Promise<{ error: string } | { replaced: boolean }> {
  const application = await prisma.application.findUnique({
    where: { id: applicationId, awaitingReview: false },
    select: { status: true, messageDraft: true, documents: { where: { kind: DocumentKind.EMAIL }, select: { units: true } } },
  });
  if (!application) return { error: "That application no longer exists." };
  if (message.kind !== "follow-up" && application.status !== ApplicationStatus.OFFER) return { error: "Only an application at Offer can have an answer to the offer." };
  if (message.kind === "follow-up" && application.status === ApplicationStatus.DRAFT) return { error: "A Draft hasn't been sent yet, so there's nothing to follow up on." };
  const units = unitsSchema.safeParse(application.documents[0]?.units);
  const to = message.to || (units.success ? emailParts(units.data).to : "");
  const draft: MessageDraft = { kind: message.kind, to, subject: message.subject, body: message.body, writtenWith: WRITTEN_IN_CLAUDE, at: new Date().toISOString() };
  await prisma.application.update({ where: { id: applicationId }, data: { messageDraft: draft } });
  return { replaced: application.messageDraft !== null };
}
