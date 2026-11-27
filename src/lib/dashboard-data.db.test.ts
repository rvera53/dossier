import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

import { createTestClient, resetDatabase, TEST_PROFILE_ID } from "@/test/db";

import { seedBuiltIns } from "../../prisma/seed/built-ins";
import { seedDemo } from "../../prisma/seed/demo";

import { loadDashboard, loadWeeklyMatches } from "./dashboard-data";

const db = vi.hoisted(() => ({ client: undefined as ReturnType<typeof createTestClient> | undefined }));
vi.mock("@/lib/prisma", async () => {
  const { createTestClient } = await import("@/test/db");
  db.client = createTestClient();
  return { prisma: db.client };
});

const prisma = () => db.client!;
const now = new Date(2026, 8, 27, 12);

beforeEach(async () => {
  await resetDatabase(prisma());
  await seedBuiltIns(prisma());
  await seedDemo(prisma(), { now });
});
afterAll(() => prisma().$disconnect());

describe("loadDashboard against the demo seed (E9-6)", () => {
  it("has 7 sent, 5 heard back (71%) and 3 that reached an interview", async () => {
    const figures = await loadDashboard({}, now);
    expect(figures).toMatchObject({ sent: 7, heardBack: 5, heardBackPercent: 71, reachedInterview: 3 });
    expect(figures.funnel.map((step) => step.count)).toEqual([7, 5, 3, 2, 0]);
    expect(figures.funnel.map((step) => step.stopped)).toEqual([
      { open: 2, rejected: 0, declined: 0, archived: 0 },
      { open: 1, rejected: 1, declined: 0, archived: 0 },
      { open: 1, rejected: 0, declined: 0, archived: 0 },
      { open: 1, rejected: 0, declined: 1, archived: 0 },
      { open: 0, rejected: 0, declined: 0, archived: 0 },
    ]);
    expect(figures.byStatus).toEqual({ DRAFT: 2, SENT: 2, SCREENING: 1, INTERVIEW: 1, OFFER: 1, ACCEPTED: 0, REJECTED: 1, DECLINED: 1 });
  });

  it("lists the interview and the offer first, then what's due this week (E28-4, local change)", async () => {
    const figures = await loadDashboard({ timeZone: "Europe/Amsterdam" }, now);
    expect(figures.needsYou.map((item) => `${item.priority} ${item.company}: ${item.reason}${item.due ? ` · ${item.due}` : ""}`)).toEqual([
      "high Northstar Health: Interview. · tomorrow, 14:00",
      "high Oaken Studio: An offer is waiting on your decision.",
      "medium Kestrel Maps: Sent Sun 20 Sep, no reply. · quiet for 7 days",
      // Ledgerly's deadline is three weeks out: not this week, and not undated.
      "medium Brightline Transit: Still a draft. · apply by Sat 3 Oct · 6 days",
    ]);
    expect(figures.needsYou.map((item) => item.soon)).toEqual([true, false, true, true]);
  });

  it("nudges sooner or later as set (E9-9)", async () => {
    const quiet = async (quietDays: number) =>
      (await loadDashboard({ quietDays }, now)).needsYou.filter((item) => item.action === "Follow up").map((item) => item.company);
    expect(await quiet(3)).toEqual(["Kestrel Maps", "Tidewater Energy", "Meridian Bank"]);
    expect(await quiet(14)).toEqual([]);
  });

  it("still counts archived applications in the funnel", async () => {
    await prisma().application.updateMany({ where: { company: "Quill & Co" }, data: { archivedAt: now } });
    const figures = await loadDashboard({}, now);
    expect(figures).toMatchObject({ sent: 7, heardBack: 5, reachedInterview: 3 });
    expect(figures.byStatus.DECLINED).toBe(1);
    // Closed before it was archived, so it still counts as declined.
    expect(figures.funnel[3].stopped).toMatchObject({ declined: 1, archived: 0 });
  });

  it("counts an application archived while still open apart (decided 16 October 2026)", async () => {
    await prisma().application.updateMany({ where: { company: "Kestrel Maps" }, data: { archivedAt: now } });
    const figures = await loadDashboard({}, now);
    expect(figures.funnel[0].stopped).toEqual({ open: 1, rejected: 0, declined: 0, archived: 1 });
  });
});

describe("loadWeeklyMatches (local change)", () => {
  const breakdown = (covered: number, total: number) => ({
    factors: [],
    cap: null,
    requirements: Array.from({ length: total }, (_, index) => ({ text: `Requirement ${index}`, mustHave: false, covered: index < covered, evidence: null })),
  });
  const score = (externalId: string, covered: number, total: number, daysAgo = 1) =>
    prisma().postingScore.create({
      data: {
        source: "LINKEDIN",
        externalId,
        profileId: TEST_PROFILE_ID,
        score: 50,
        reasons: [],
        redFlags: [],
        scoredWith: "test",
        breakdown: breakdown(covered, total),
        updatedAt: new Date(now.getTime() - daysAgo * 86_400_000),
      },
    });
  const posting = (externalId: string, extra: { title?: string; dismissedAt?: Date } = {}) =>
    prisma().posting.create({
      data: { source: "LINKEDIN", externalId, title: extra.title ?? `Role ${externalId}`, company: "Acme", place: "Remote", url: `https://example.org/${externalId}`, dismissedAt: extra.dismissedAt },
    });

  it("counts the week's scored postings and lists the best kept ones by what they cover", async () => {
    await prisma().postingScore.deleteMany();
    await Promise.all(["a", "b", "c", "d", "e", "gone", "untitled", "none"].map((id) => posting(id, id === "gone" ? { dismissedAt: now } : id === "untitled" ? { title: "" } : {})));
    await Promise.all([
      score("a", 4, 6), score("b", 2, 6), score("c", 6, 7), score("d", 1, 6), score("e", 3, 4),
      score("gone", 7, 7), score("untitled", 7, 7), score("none", 0, 0), score("unknown", 5, 5), score("old", 9, 9, 9),
    ]);
    const matches = await loadWeeklyMatches(now);
    expect(matches.scored).toBe(9);
    expect(matches.top.map((match) => [match.title, `${match.covered}/${match.total}`, match.fit])).toEqual([
      ["Role c", "6/7", "Strong fit"],
      ["Role e", "3/4", "Strong fit"],
      ["Role a", "4/6", "Good fit"],
      ["Role b", "2/6", "Partial fit"],
    ]);
    expect(matches.top[0]).toMatchObject({ company: "Acme", place: "Remote", url: "https://example.org/c" });
  });

  it("is empty without scores this week", async () => {
    await prisma().postingScore.deleteMany();
    expect(await loadWeeklyMatches(now)).toEqual({ scored: 0, top: [] });
  });
});
