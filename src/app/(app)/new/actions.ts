"use server";

import { createHash } from "node:crypto";

import { z } from "zod";

import type { Posting, PostingScore } from "@/generated/prisma/client";
import { ApplicationStatus, JobStatus, Tone } from "@/generated/prisma/enums";
import { DOCUMENTS_TO_WRITE } from "@/lib/settings";
import { action, ActionError } from "@/lib/action";
import { createDraftApplication, createSentApplication } from "@/lib/application-create";
import { matchFromRequirements, matchSchema } from "@/lib/application-data";
import { CLAUDE_CHAT } from "@/lib/connector/claude-chat";
import { handOffFoundPosting, handOffPastedPosting } from "@/lib/connector/handoff";
import { stringsOf } from "@/lib/agent/candidates";
import { breakdownOf } from "@/lib/fit";
import { postingText, type FoundPosting } from "@/lib/job-search/search";
import { readPostingJob, type ReadPostingResult } from "@/lib/jobs/read-posting";
import { scorePastedPostingJob } from "@/lib/jobs/score-posting";
import { startJob } from "@/lib/jobs/runner";
import { writeApplicationJob, writeApplicationJobKey } from "@/lib/jobs/write-application";
import { fetchPosting } from "@/lib/posting-fetch";
import { companyKey } from "@/lib/dedupe";
import { PASTED_SOURCE } from "@/lib/job-search/sources";
import { saveScore } from "@/lib/posting-scores";
import { foundFromPosting, savePosting } from "@/lib/postings";
import { prisma } from "@/lib/prisma";
import { findOrCreateSkill } from "@/lib/profile-entries";
import { levelsProblem, listProfiles, profileIdOr } from "@/lib/profiles";
import { loadSettings } from "@/lib/settings-data";
import { TONES } from "@/lib/tones";

/** "Read the posting →": starts reading it in the background and returns the job's id (E7-2). */
export const startReadingPosting = action(
  z.object({
    posting: z.string().trim().min(1, "Paste a job posting first.").max(100_000),
    /** The profile it's made from (E24-6): its match, documents and application are that profile's. */
    profileId: z.string().min(1).optional(),
    /** The Positions posting it was started from (E14-8), whose kept score answers How you match (E25-7). */
    postingId: z.string().min(1).max(100).nullish(),
  }),
  async ({ posting, profileId, postingId }) => {
    const stored = postingId ? await prisma.posting.findUnique({ where: { id: postingId }, select: { source: true, externalId: true } }) : null;
    return startJob(readPostingJob, { posting, profileId: await profileIdOr(profileId), ...(stored ? { scored: stored } : {}) });
  },
);

/**
 * "Write it with Claude →" (#221, the connector on and no AI model of
 * Dossier's own): keeps the posting for the connector to read and gives the
 * claude.ai chat to open, where Claude writes the application on the user's
 * own Claude plan.
 */
export const handOffToClaude = action(
  z.object({
    posting: z.string().trim().min(1, "Paste a job posting first.").max(100_000),
    postingUrl: z.string().trim().max(2000),
    /** The profile chosen (E24-6): Claude is told its name when there are several. */
    profileId: z.string().min(1).optional(),
  }),
  async ({ posting, postingUrl, profileId }) => {
    const profiles = await listProfiles();
    const profile = profiles.length > 1 ? (profiles.find((entry) => entry.id === profileId) ?? profiles[0]).name : "";
    return { url: await handOffPastedPosting({ text: posting, url: /^https?:\/\//i.test(postingUrl) ? postingUrl : "", profile }) };
  },
);

const detailsSchema = z.object({
  title: z.string().trim().max(300),
  company: z.string().trim().max(200),
  role: z.string().trim().max(200),
  location: z.string().trim().max(200),
  mode: z.string().trim().max(200),
  salary: z.string().trim().max(200),
  deadline: z.union([z.literal(""), z.iso.date()]),
});

/** "Score it" in the review (public issue 66): how well the posting fits, with reasons, in the background. */
export const startScoringPosting = action(
  z.object({
    posting: z.string().trim().min(1).max(100_000),
    details: detailsSchema.pick({ title: true, company: true, location: true, mode: true, salary: true }),
    /** The profile chosen for the application (E24-6). */
    profileId: z.string().min(1).optional(),
  }),
  async ({ posting, details, profileId }) => {
    // Scoring waits until the profile's levels are chosen (E24-3).
    const waiting = await levelsProblem(profileId);
    if (waiting) throw new ActionError(`${waiting.message} Choose them in Profile → Jobs it's for.`);
    return startJob(scorePastedPostingJob, { posting, ...details, profileId: await profileIdOr(profileId) });
  },
);

const STALE = "That reading of the posting is no longer available. Read the posting again.";

/** The finished job that read the posting, with its input and result. */
async function finishedReading(id: string) {
  const job = await prisma.job.findUnique({ where: { id } });
  if (!job || job.type !== readPostingJob.type || job.status !== JobStatus.DONE) throw new ActionError(STALE);
  return { input: readPostingJob.input.parse(job.input), result: readPostingJob.result.parse(job.result) };
}

/**
 * "Write resume and letter" (E31-4, decided 17 November 2026): makes the
 * Draft application at once, from the reading and the details as edited,
 * and writes its documents into it on the server. Returns the application's
 * id, to open it; a second click returns the same one.
 */
export const startWritingApplication = action(
  z.object({
    readJobId: z.string().min(1),
    details: detailsSchema,
    match: matchSchema,
    tone: z.enum(Tone),
    note: z.string().trim().max(2000),
    write: z.enum(DOCUMENTS_TO_WRITE).default("both"),
    /** The documents' language; "" for Settings', else the posting's. */
    language: z.string().trim().max(60).default(""),
    /** "I don't have this" before writing (E30-5). */
    knownGaps: z.array(z.string().max(500)).max(100).default([]),
    postingUrl: z.string().max(2000),
    /** The Find jobs posting it was started from (E14-8). */
    postingId: z.string().min(1).max(100).nullish(),
    /** The startup it was started from on Startups (#222). */
    startupId: z.string().min(1).max(100).nullish(),
  }),
  async ({ readJobId, details, match, tone, note, write, language, knownGaps, postingUrl, postingId, startupId }) => {
    const reading = await finishedReading(readJobId);
    const { id, isNew } = await createDraftApplication({
      reading: { posting: reading.input.posting, ...reading.result },
      readJobId,
      match,
      details,
      postingUrl: postingLink(postingUrl),
      tone,
      note,
      language,
      knownGaps,
      postingId: postingId ?? null,
      startupId: startupId ?? null,
      // Made from the profile it was read with (E24-6).
      profileId: reading.input.profileId,
    });
    if (isNew) await startJob(writeApplicationJob, { applicationId: id, write }, { key: writeApplicationJobKey(id), applicationId: id });
    return id;
  },
);

/**
 * "Add to profile" on a gap before writing (E30-5 on New application): the
 * skill into the profile it's read with, linked to the role it was used in,
 * with what was done there as a line of that role.
 */
export const addGapSkill = action(
  z.object({
    profileId: z.string().min(1).optional(),
    name: z.string().trim().min(1).max(100),
    experienceId: z.string().min(1).nullish(),
    did: z.string().trim().max(500).optional(),
  }),
  async ({ profileId: asked, name, experienceId, did: typed }) => {
    const profileId = await profileIdOr(asked);
    // One line in the role: a line break would make it two of its points.
    const did = typed?.replace(/\s+/g, " ").trim();
    const role = experienceId ? await prisma.experience.findFirst({ where: { id: experienceId, profileId }, select: { id: true, company: true, role: true, bullets: true } }) : null;
    if (experienceId && !role) throw new ActionError("That role is no longer in your profile. Reload the page to see what's there now.");
    const { skill } = await findOrCreateSkill(profileId, name);
    if (role) {
      await prisma.experienceSkill.upsert({ where: { experienceId_skillId: { experienceId: role.id, skillId: skill.id } }, create: { experienceId: role.id, skillId: skill.id }, update: {} });
      if (did) await prisma.experience.update({ where: { id: role.id }, data: { bullets: role.bullets.trim() ? `${role.bullets.trimEnd()}\n${did}` : did } });
    }
    return { name: skill.name, where: role ? role.company.trim() || role.role.trim() : "", experienceId: role?.id ?? null };
  },
);

/**
 * Local change: a gap that's experience rather than a skill, such as
 * "customer onboarding", added as a line in the role where it was done.
 */
export const addGapExperience = action(
  z.object({
    profileId: z.string().min(1).optional(),
    experienceId: z.string().max(100),
    did: z.string().max(500),
  }),
  async ({ profileId: asked, experienceId, did: typed }) => {
    const did = typed.replace(/\s+/g, " ").trim();
    if (!experienceId) throw new ActionError("Choose the role first.");
    if (!did) throw new ActionError("Say what you did there first.");
    const profileId = await profileIdOr(asked);
    const role = await prisma.experience.findFirst({ where: { id: experienceId, profileId }, select: { id: true, company: true, role: true, bullets: true } });
    if (!role) throw new ActionError("That role is no longer in your profile. Reload the page to see what's there now.");
    await prisma.experience.update({ where: { id: role.id }, data: { bullets: role.bullets.trim() ? `${role.bullets.trimEnd()}\n${did}` : did } });
    return { where: role.company.trim() || role.role.trim(), experienceId: role.id };
  },
);

/**
 * "Not applying? Save it for later" (E31-3, decided 17 November 2026): the
 * posting goes into Positions under Saved, with the source "Pasted", and
 * its score from the reading. One started from Positions is saved there.
 */
export const savePostingForLater = action(
  z.object({
    posting: z.string().trim().min(1, "Paste a job posting first.").max(100_000),
    postingUrl: z.string().max(2000),
    details: detailsSchema.pick({ title: true, company: true, role: true, location: true, mode: true, salary: true }),
    /** The reading, for its score against the profile. */
    readJobId: z.string().min(1).nullish(),
    postingId: z.string().min(1).max(100).nullish(),
  }),
  async ({ posting, postingUrl, details, readJobId, postingId }) => {
    if (postingId) {
      const { count } = await prisma.posting.updateMany({ where: { id: postingId }, data: { savedAt: new Date(), dismissedAt: null, archivedAt: null, removedAt: null } });
      if (count > 0) return postingId;
    }
    let url = "";
    try {
      url = postingLink(postingUrl);
    } catch {
      // A link that isn't one stays out; the text is what's saved.
    }
    const found = pastedPosting(posting, url, details);
    const saved = await savePosting(found);
    await prisma.posting.update({ where: { id: saved.id }, data: { matchCompany: companyKey(details.company) } });
    if (readJobId) {
      const reading = await finishedReading(readJobId).catch(() => null);
      if (reading?.result.fit) await saveScore(found, reading.result.fit, reading.result.matchedWith, await profileIdOr(reading.input.profileId));
    }
    return saved.id;
  },
);

/** A pasted posting as Positions keeps it, with the details known so far. */
function pastedPosting(posting: string, url: string, details: { title: string; company: string; role: string; location: string; mode: string; salary: string }): FoundPosting {
  return {
    source: PASTED_SOURCE,
    // The same text saved twice is one posting.
    externalId: createHash("sha256").update(posting.replace(/\s+/g, " ").trim()).digest("hex").slice(0, 32),
    title: details.role || details.title,
    company: details.company,
    place: details.location,
    remote: /\b(remote|home ?office)\b/i.test(details.mode) ? true : null,
    salary: details.salary,
    postedAt: null,
    url,
    via: "",
    description: posting,
    complete: true,
  };
}

/** The name Claude is told when there are several profiles (E24-6); "" with one. */
async function profileNameFor(profileId: string): Promise<string> {
  const profiles = await listProfiles();
  return profiles.length > 1 ? (profiles.find((entry) => entry.id === profileId) ?? profiles[0]).name : "";
}

// Local change: with the connector on and no AI model of Dossier's own,
// "Score it with Claude" hands the posting to a Claude chat, and New
// application waits for the score Claude saves, then shows it as the review.
// The posting is always kept in Saved, so the score shows in Positions too.

const postingIdSchema = z.string().min(1).max(100);

/** Keeps the posting in Saved: the one from Positions it was started from, or the pasted text as a posting of its own. */
async function keepInSaved(posting: string, postingUrl: string, postingId: string | null | undefined): Promise<Posting> {
  const marks = { savedAt: new Date(), dismissedAt: null, archivedAt: null, removedAt: null };
  if (postingId) {
    const { count } = await prisma.posting.updateMany({ where: { id: postingId }, data: marks });
    if (count > 0) return prisma.posting.findUniqueOrThrow({ where: { id: postingId } });
  }
  let url = "";
  try {
    url = postingLink(postingUrl);
  } catch {
    // A link that isn't one stays out; the text is what's kept.
  }
  const found = pastedPosting(posting, url, { title: "", company: "", role: "", location: "", mode: "", salary: "" });
  // Pasted again: it keeps the details Claude read from it the first time.
  const existing = await prisma.posting.findUnique({ where: { source_externalId: { source: found.source, externalId: found.externalId } } });
  if (existing) return prisma.posting.update({ where: { id: existing.id }, data: marks });
  return savePosting(found);
}

/**
 * "Score it with Claude": keeps the posting in Saved and gives the claude.ai
 * chat that scores it against the chosen profile, with when it was handed
 * over, so only a score saved after that counts.
 */
export const scoreWithClaude = action(
  z.object({
    posting: z.string().trim().min(1, "Paste a job posting first.").max(100_000),
    postingUrl: z.string().max(2000),
    profileId: z.string().min(1).optional(),
    /** The Positions posting it was started from (E14-8). */
    postingId: postingIdSchema.nullish(),
  }),
  async ({ posting, postingUrl, profileId: asked, postingId }) => {
    const profileId = await profileIdOr(asked);
    // As in Dossier, nothing scores against a profile until its levels are chosen (E24-3); save_job_scores would refuse it.
    const waiting = await levelsProblem(profileId);
    if (waiting) throw new ActionError(`${waiting.message} Choose them in Profile → Jobs it's for.`);
    const since = new Date();
    const row = await keepInSaved(posting, postingUrl, postingId);
    const url = await handOffFoundPosting(foundFromPosting(row), "score", { profile: await profileNameFor(profileId), pasted: row.source === PASTED_SOURCE });
    return { url, postingId: row.id, since: since.toISOString() };
  },
);

/** The posting and Claude's score as a reading, so the review shows it as it shows one of Dossier's own. */
function readingFromScore(row: Posting, kept: PostingScore): ReadPostingResult {
  const breakdown = breakdownOf(kept.breakdown);
  const requirements = breakdown?.requirements ?? [];
  const fit = { score: kept.score, reasons: stringsOf(kept.reasons), redFlags: stringsOf(kept.redFlags), breakdown };
  return {
    extracted: {
      title: [row.title, row.company].filter((part) => part.trim()).join(" · ") || null,
      company: row.company || null,
      role: row.title || null,
      location: row.place || null,
      mode: row.remote ? "Remote" : null,
      salary: row.salary || null,
      deadline: null,
      requirements: requirements.map((requirement) => ({ text: requirement.text, kind: requirement.skill ? "skill" : "other", skill: requirement.skill ?? null, years: null, language: null })),
      asksForReferences: false,
      language: null,
    },
    extractedWith: CLAUDE_CHAT,
    match: matchFromRequirements(requirements),
    matchedWith: kept.scoredWith,
    fit,
  };
}

/** Claude's score for the posting, as a reading, once it's saved after `since`; null until then. */
export const claudeScore = action(
  z.object({ postingId: postingIdSchema, profileId: z.string().min(1).optional(), since: z.iso.datetime() }),
  async ({ postingId, profileId, since }) => {
    const row = await prisma.posting.findUnique({ where: { id: postingId } });
    if (!row) throw new ActionError("That posting is no longer in Positions. Go back to the posting and score it again.");
    const kept = await prisma.postingScore.findUnique({
      where: { source_externalId_profileId: { source: row.source, externalId: row.externalId, profileId: await profileIdOr(profileId) } },
    });
    return kept && kept.updatedAt >= new Date(since) ? readingFromScore(row, kept) : null;
  },
);

/**
 * "Write it with Claude" from the review: the chat that writes the resume and
 * letter for the posting Claude scored, with what "How to write it" says.
 */
export const writeScoredWithClaude = action(
  z.object({
    postingId: postingIdSchema,
    profileId: z.string().min(1).optional(),
    tone: z.enum(Tone),
    /** "" for the default: Settings', else the posting's. */
    language: z.string().trim().max(60),
    note: z.string().trim().max(2000),
    knownGaps: z.array(z.string().trim().max(300)).max(50),
  }),
  async ({ postingId, profileId: asked, tone, language, note, knownGaps }) => {
    const row = await prisma.posting.findUnique({ where: { id: postingId } });
    if (!row) throw new ActionError("That posting is no longer in Positions. Go back to the posting and start again.");
    const profileId = await profileIdOr(asked);
    const since = new Date();
    const writing = { tone: TONES[tone].label, language: language || ((await loadSettings()).docLanguage ?? ""), note, gaps: knownGaps };
    const url = await handOffFoundPosting(foundFromPosting(row), "write", { profile: await profileNameFor(profileId), writing });
    return { url, since: since.toISOString() };
  },
);

/** The application Claude saved for the posting after `since`, so New application can open it; null until then. */
export const claudeApplication = action(z.object({ postingId: postingIdSchema, since: z.iso.datetime() }), async ({ postingId, since }) => {
  const row = await prisma.posting.findUnique({ where: { id: postingId } });
  if (!row) return null;
  const after = { createdAt: { gte: new Date(since) }, awaitingReview: false };
  // Tied to the posting, unless the posting already had one: then by its text, as save_application keeps it.
  const saved = await prisma.application.findFirst({
    where: { ...after, OR: [...(row.applicationId ? [{ id: row.applicationId }] : []), { postingText: postingText(foundFromPosting(row)) }] },
    orderBy: { createdAt: "desc" },
    select: { id: true },
  });
  return saved?.id ?? null;
});

/**
 * "Fetch" (E7-8, NEW-9): the posting's text from its link, for the user to
 * check before it's read. The request goes to the job site from the server.
 */
export const fetchPostingText = action(z.object({ link: z.string().max(2000) }), async ({ link }) => {
  const url = postingLink(link);
  if (!url) throw new ActionError("Enter the link to the posting first.");
  const fetched = await fetchPosting(url);
  if (!fetched.ok) throw new ActionError(fetched.error);
  // Shown with a warning when it looks like menus or links (#232): the user checks it either way.
  return { text: fetched.text, url: fetched.url, doubtful: fetched.doubtful };
});

/** A link as typed, with https:// added when it has no scheme; empty stays empty. */
function postingLink(value: string): string {
  const link = value.trim();
  if (!link) return "";
  const withScheme = /^[a-z][a-z\d+.-]*:\/\//i.test(link) ? link : `https://${link}`;
  try {
    const url = new URL(withScheme);
    if (url.protocol === "http:" || url.protocol === "https:") return url.toString();
  } catch {
    // Not a link.
  }
  throw new ActionError("The link to the posting doesn't look like a web address. Fix it or leave it empty.");
}

/** The statuses an application sent before Dossier can be added in (public #129). */
const SENT_STATUSES = [
  ApplicationStatus.SENT,
  ApplicationStatus.SCREENING,
  ApplicationStatus.INTERVIEW,
  ApplicationStatus.OFFER,
  ApplicationStatus.ACCEPTED,
  ApplicationStatus.REJECTED,
  ApplicationStatus.DECLINED,
] as const;

/**
 * "Already sent it?" (public #129): adds an application sent before Dossier,
 * with no documents written, and returns its id. Nothing goes to the AI.
 */
export const addSentApplication = action(
  z.object({
    posting: z.string().trim().max(100_000),
    postingUrl: z.string().max(2000),
    company: z.string().trim().max(200),
    role: z.string().trim().max(200),
    sentOn: z.iso.date("Give the day you sent it."),
    status: z.enum(SENT_STATUSES),
    profileId: z.string().min(1).optional(),
    postingId: z.string().min(1).max(100).nullish(),
    startupId: z.string().min(1).max(100).nullish(),
  }),
  async ({ posting, postingUrl, company, role, sentOn, status, profileId, postingId, startupId }) => {
    if (!company && !role) throw new ActionError("Give the company or the role.");
    // A day ahead allows for time zones east of the server's.
    if (Date.parse(`${sentOn}T00:00:00Z`) > Date.now() + 24 * 60 * 60 * 1000) throw new ActionError("The day you sent it can't be in the future.");
    return createSentApplication({ posting, postingUrl: postingLink(postingUrl), company, role, sentOn, status, profileId, postingId, startupId });
  },
);
