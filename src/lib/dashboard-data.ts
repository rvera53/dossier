import "server-only";

import { dashboardFigures, TOP_MATCHES, type DashboardFigures, type DashboardOptions, type WeeklyMatches } from "@/lib/dashboard";
import { prisma } from "@/lib/prisma";

/**
 * Every dashboard figure, from all applications, archived ones included
 * (E9-6), for a period (E9-8), with the follow-up threshold and time zone
 * for "Worth a look" (E9-9).
 */
export async function loadDashboard(options: DashboardOptions = {}, now = new Date()): Promise<DashboardFigures> {
  // Agent drafts count once they're approved (#195).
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
      createdAt: true,
      updatedAt: true,
      events: { select: { at: true }, orderBy: { at: "desc" }, take: 1 },
    },
  });
  return dashboardFigures(
    applications.map((application) => ({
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
      createdAt: application.createdAt,
      updatedAt: application.updatedAt,
    })),
    now,
    options,
  );
}

const WEEK_MS = 7 * 86_400_000;

/**
 * "Best matches this week" (local change): every posting scored in the last
 * seven days, counted, and the best of them that are kept as postings, so
 * they have a title to show. Dismissed postings stay out.
 */
export async function loadWeeklyMatches(now = new Date()): Promise<WeeklyMatches> {
  const since = new Date(now.getTime() - WEEK_MS);
  const scores = await prisma.postingScore.findMany({
    where: { updatedAt: { gte: since } },
    select: { source: true, externalId: true, score: true },
    orderBy: [{ score: "desc" }, { updatedAt: "desc" }],
  });
  if (scores.length === 0) return { scored: 0, top: [] };
  const postings = await prisma.posting.findMany({
    where: { dismissedAt: null, OR: scores.map(({ source, externalId }) => ({ source, externalId })) },
    select: { id: true, source: true, externalId: true, title: true, company: true, place: true, url: true },
  });
  const byKey = new Map(postings.map((posting) => [`${posting.source}:${posting.externalId}`, posting]));
  const top = scores
    .flatMap(({ source, externalId, score }) => {
      const posting = byKey.get(`${source}:${externalId}`);
      return posting?.title ? [{ id: posting.id, title: posting.title, company: posting.company, place: posting.place, score, url: posting.url }] : [];
    })
    .slice(0, TOP_MATCHES);
  return { scored: scores.length, top };
}
