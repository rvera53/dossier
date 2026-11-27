import "server-only";

import { dashboardFigures, TOP_MATCHES, type DashboardApplication, type DashboardFigures, type DashboardOptions, type WeeklyMatches } from "@/lib/dashboard";
import { breakdownOf } from "@/lib/fit";
import { byBestFit, coverageOf, fitWords } from "@/lib/posting-coverage";
import { latestContact } from "@/lib/application-flag";
import { prisma } from "@/lib/prisma";

/**
 * Every dashboard figure, from all applications, archived ones included
 * (E9-6), for a period (E9-8), with the follow-up threshold and time zone
 * for Needs you (E9-9, E28-4).
 */
export async function loadDashboard(options: DashboardOptions = {}, now = new Date()): Promise<DashboardFigures> {
  return dashboardFigures(await loadDashboardApplications(), now, options);
}

/** Every application as the dashboard reads it; agent drafts count once they're approved (#195). */
export async function loadDashboardApplications(): Promise<DashboardApplication[]> {
  const applications = await prisma.application.findMany({
    where: { awaitingReview: false },
    select: {
      id: true,
      title: true,
      company: true,
      role: true,
      status: true,
      furthestStage: true,
      archivedAt: true,
      deadline: true,
      sentAt: true,
      nextInterviewAt: true,
      contactedAt: true,
      offer: { select: { decideBy: true } },
      createdAt: true,
      updatedAt: true,
      events: { select: { at: true }, orderBy: { at: "desc" }, take: 1 },
      // A reply in or a follow-up out restarts "Quiet for" (E29-7).
      emails: { where: { dismissedAt: null }, select: { sentAt: true }, orderBy: { sentAt: "desc" }, take: 1 },
    },
  });
  return applications.map((application) => ({
      id: application.id,
      company: application.company.trim(),
      role: application.role.trim() || application.title.trim() || "Untitled application",
      status: application.status,
      furthestStage: application.furthestStage,
      archived: application.archivedAt !== null,
      deadline: application.deadline,
      lastStatusChange: application.events[0]?.at ?? null,
      sentAt: application.sentAt,
      nextInterviewAt: application.nextInterviewAt,
      lastContactAt: latestContact(application.emails[0]?.sentAt, application.contactedAt),
      decideBy: application.offer?.decideBy ?? null,
      createdAt: application.createdAt,
      updatedAt: application.updatedAt,
    }));
}

const WEEK_MS = 7 * 86_400_000;

/**
 * "Best matches this week" (local change): the postings scored in the last
 * seven days, counted once each, and the best of them still kept in
 * Positions, by Best fit (the share of requirements covered). A posting
 * scored against several profiles counts with its best coverage.
 */
export async function loadWeeklyMatches(now = new Date()): Promise<WeeklyMatches> {
  const since = new Date(now.getTime() - WEEK_MS);
  const scores = await prisma.postingScore.findMany({
    where: { updatedAt: { gte: since } },
    select: { source: true, externalId: true, breakdown: true, updatedAt: true },
  });
  const best = new Map<string, { source: string; externalId: string; coverage: ReturnType<typeof coverageOf>; at: number }>();
  for (const score of scores) {
    const key = `${score.source}:${score.externalId}`;
    const entry = { source: score.source, externalId: score.externalId, coverage: coverageOf({ breakdown: breakdownOf(score.breakdown) }), at: score.updatedAt.getTime() };
    const known = best.get(key);
    if (!known || byBestFit(entry, known) < 0) best.set(key, entry);
  }
  if (best.size === 0) return { scored: 0, top: [] };
  const ranked = [...best.values()].filter((entry) => entry.coverage.total > 0).sort(byBestFit);
  const postings = ranked.length
    ? await prisma.posting.findMany({
        where: { dismissedAt: null, removedAt: null, OR: ranked.map(({ source, externalId }) => ({ source, externalId })) },
        select: { id: true, source: true, externalId: true, title: true, company: true, place: true, url: true },
      })
    : [];
  const byKey = new Map(postings.map((posting) => [`${posting.source}:${posting.externalId}`, posting]));
  const top = ranked
    .flatMap((entry) => {
      const posting = byKey.get(`${entry.source}:${entry.externalId}`);
      if (!posting?.title) return [];
      return [{ id: posting.id, title: posting.title, company: posting.company, place: posting.place, url: posting.url, covered: entry.coverage.hit, total: entry.coverage.total, fit: fitWords(entry.coverage) }];
    })
    .slice(0, TOP_MATCHES);
  return { scored: best.size, top };
}
