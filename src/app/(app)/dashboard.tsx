import Link from "next/link";
import type { ReactNode } from "react";

import { buttonClassName } from "@/components/ui/button";
import { StatusDot } from "@/components/ui/status-dot";
import type { ApplicationStatus } from "@/generated/prisma/enums";
import { statusHref } from "@/lib/applications-list";
import { DEFAULT_QUIET_DAYS, type DashboardFigures, type DashboardPeriod, type WeeklyMatches } from "@/lib/dashboard";
import type { DayPeriod } from "@/lib/greeting";
import { STATUSES, statusInfo } from "@/lib/status";

import { ActivityChart } from "./activity-chart";
import { DailyNote, type DailyNoteValue } from "./daily-note";
import { Greeting } from "./greeting";
import { NeedsYou } from "./needs-you";
import { PeriodControl, PeriodProvider, PeriodScoped } from "./period-filter";

const card = "flex flex-col rounded-panel border border-line-card bg-card";
const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

/**
 * The dashboard (DSH-1 to DSH-6, laid out as the UI refresh's 2a, E28-1,
 * then as a monitoring console, local change): a header with today's date,
 * the greeting and what needs the user this week; then two zones. On the
 * left, "Your search so far", which the period scopes: key figures as tiles,
 * where things stand as a ring, the funnel as bars, and week by week. On the
 * right, this week, which it doesn't: the calendar and the week's best
 * matches. Under both, Needs you as a table with a priority column. Below
 * about 1500px the zones stack, the left one first.
 */
export function Dashboard({
  figures,
  firstName,
  period,
  today,
  range = "all",
  quietDays = DEFAULT_QUIET_DAYS,
  empty,
  calendar,
  note,
  matches,
}: {
  figures: DashboardFigures;
  firstName: string;
  period: DayPeriod;
  /** "Monday, 16 November", in the user's time zone. */
  today?: string;
  /** The time filter (E9-8). */
  range?: DashboardPeriod;
  /** Days without news before a follow-up is suggested (E9-9). */
  quietDays?: number;
  /** No applications at all yet. */
  empty: boolean;
  /** The calendar (E15-6), which the time filter doesn't scope. */
  calendar?: ReactNode;
  /** Today's note (E28-6): its text, null until it's written, "hidden" for today, or undefined for none. */
  note?: DailyNoteValue | "hidden";
  /** The week's scored postings (local change); the period doesn't scope them. */
  matches?: WeeklyMatches;
}) {
  const { sent, heardBack } = figures.overall;
  const thisWeek = figures.needsYou.filter((item) => item.soon).length;
  return (
    <>
      <header className="-mx-px bg-paper pt-2">
        <div className="flex flex-col gap-1 rounded-t-panel border border-b-0 border-line-card bg-surface px-12 pt-7">
          {note !== undefined && note !== "hidden" && (
            <div className="pb-6">
              <DailyNote initial={note} />
            </div>
          )}
          {today && <p className="text-meta text-muted">{today}</p>}
          <h1 className="font-display text-title text-pretty">
            <Greeting name={firstName} serverPeriod={period} />
          </h1>
          <p className="pt-1 text-lead text-pretty text-muted">
            {sent > 0 ? `${sent} sent, ${heardBack} heard back. ` : "Nothing sent yet. "}
            <strong className="font-medium text-ink">
              {thisWeek > 0 ? `${plural(thisWeek, "thing needs", "things need")} you this week.` : empty ? "Your first application is only a paste away." : "Nothing needs you this week."}
            </strong>
          </p>
        </div>
      </header>

      <div className="@container px-12 pt-7 pb-[72px]">
        <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-6 @min-[1500px]:grid-cols-[minmax(0,1fr)_480px]">
          {empty ? (
            <Welcome />
          ) : (
            <PeriodProvider period={range}>
              <section aria-labelledby="search-heading" className="flex min-w-0 flex-col gap-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <h2 id="search-heading" className="text-meta text-muted">
                    Your search so far
                  </h2>
                  <PeriodControl aria-label="Period" />
                </div>
                <PeriodScoped className="flex flex-col gap-5">
                  <KeyFigures figures={figures} />
                  <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-5 @min-[900px]:grid-cols-2">
                    <WhereThingsStand byStatus={figures.byStatus} />
                    <Funnel figures={figures} />
                  </div>
                  <ActivityChart weeks={figures.weeks} />
                </PeriodScoped>
              </section>
            </PeriodProvider>
          )}
          <section aria-labelledby="week-heading" className="@container/week flex min-w-0 flex-col gap-3">
            <h2 id="week-heading" className="flex min-h-[30px] items-center text-meta text-muted">
              This week · not affected by the period
            </h2>
            {/* One above the other in the side column; side by side when the zones stack and there's room. */}
            <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-5 @min-[900px]/week:grid-cols-2">
              {calendar}
              {matches && <BestMatches matches={matches} />}
            </div>
          </section>
          {!empty && (
            <div className="min-w-0 @min-[1500px]:col-span-2">
              <NeedsYou items={figures.needsYou} quietDays={quietDays} />
            </div>
          )}
        </div>
      </div>
    </>
  );
}

/** A card's title, the same size on every card. */
function CardTitle({ id, children }: { id: string; children: ReactNode }) {
  return (
    <h2 id={id} className="font-display text-[15px] font-semibold tracking-[-0.01em]">
      {children}
    </h2>
  );
}

/** The key figures as tiles across the top, each with its status colour (local change). */
function KeyFigures({ figures }: { figures: DashboardFigures }) {
  const { byStatus, sent, heardBack, heardBackPercent, reachedInterview, funnel } = figures;
  const applications = Object.values(byStatus).reduce((sum, count) => sum + count, 0);
  const offers = funnel.find((step) => step.stage === "OFFER")?.count ?? 0;
  const tiles = [
    { label: "Applications", value: String(applications), note: byStatus.DRAFT > 0 ? plural(byStatus.DRAFT, "still a draft", "still drafts") : "None left as drafts", color: "var(--color-status-draft)" },
    { label: "Sent", value: String(sent), note: "Everything you've sent", color: "var(--color-status-sent)" },
    { label: "Heard back", value: heardBackPercent === null ? "None yet" : `${heardBackPercent}%`, note: `${heardBack} of ${sent} sent`, color: "var(--color-status-screening)" },
    { label: "Reached interview", value: String(reachedInterview), note: reachedInterview === 0 ? "None yet" : "Interviews and beyond", color: "var(--color-status-interview)" },
    { label: "Offers", value: String(offers), note: offers === 0 ? "None yet" : "Offers and beyond", color: "var(--color-status-offer)" },
  ];
  return (
    <section aria-label="Key figures">
      <dl className="grid grid-cols-[repeat(auto-fit,minmax(150px,1fr))] gap-4">
        {tiles.map((tile) => (
          <div key={tile.label} className={`${card} gap-2.5 px-5 py-[18px]`}>
            <dt className="flex items-center gap-2 text-label text-muted">
              <span aria-hidden="true" className="size-2 rounded-[2px]" style={{ backgroundColor: tile.color }} />
              {tile.label}
            </dt>
            <dd className="font-display text-[30px] leading-none font-semibold tracking-[-0.02em] tabular-nums">{tile.value}</dd>
            <dd className="text-label text-muted">{tile.note}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

/** "Your funnel" (DSH-2): how far every sent application got, closed ones included, as bars against what was sent (local change). */
function Funnel({ figures }: { figures: DashboardFigures }) {
  const { funnel } = figures;
  const sent = funnel[0]?.count ?? 0;
  const note = (index: number) => {
    const step = funnel[index];
    if (index === 0) return "Everything you've sent";
    if (step.count === 0) return "None yet";
    return `${step.conversion}% of ${statusInfo(funnel[index - 1].stage as ApplicationStatus).label.toLowerCase()}`;
  };
  return (
    <section aria-labelledby="funnel-heading" className={`${card} gap-4 px-6 py-5`}>
      <div className="flex flex-col gap-1">
        <CardTitle id="funnel-heading">Your funnel</CardTitle>
        <p className="text-meta text-muted">How far each application you&apos;ve sent has made it.</p>
      </div>
      <ol className="flex flex-col gap-3">
        {funnel.map((step, index) => {
          const { label, color } = statusInfo(step.stage as ApplicationStatus);
          return (
            <li key={step.stage} className="flex flex-col gap-1.5">
              <div className="flex items-baseline gap-2 text-sm">
                <span className="flex-1">{label}</span>
                <span className="font-semibold tabular-nums">{step.count}</span>
                <span className="w-[150px] text-right text-meta whitespace-nowrap text-muted">{note(index)}</span>
              </div>
              <div aria-hidden="true" className="h-2 overflow-hidden rounded-full bg-track">
                <div className="h-full rounded-full" style={{ width: sent > 0 ? `${(step.count / sent) * 100}%` : 0, backgroundColor: color }} />
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

const RING_RADIUS = 54;
const RING_LENGTH = 2 * Math.PI * RING_RADIUS;
/** The gap between the ring's parts, in the ring's units. */
const RING_GAP = 2;

/** "Where things stand" (DSH-4): every application by its status now, each row opening that status's list (E28-3). */
function WhereThingsStand({ byStatus }: { byStatus: Record<ApplicationStatus, number> }) {
  const total = STATUSES.reduce((sum, { value }) => sum + byStatus[value], 0);
  const present = STATUSES.filter(({ value }) => byStatus[value] > 0);
  const lengths = present.map(({ value }) => (byStatus[value] / total) * RING_LENGTH);
  const parts = present.map(({ value, color }, index) => ({
    value,
    color,
    // A small gap between parts, unless one status holds them all.
    length: Math.max(0, lengths[index] - (total > byStatus[value] ? RING_GAP : 0)),
    start: lengths.slice(0, index).reduce((sum, length) => sum + length, 0),
  }));
  return (
    <section aria-labelledby="standing-heading" className={`${card} gap-4 px-6 py-5`}>
      <div className="flex items-baseline justify-between gap-3">
        <CardTitle id="standing-heading">Where things stand</CardTitle>
        <Link href="/applications?view=board" className="text-meta text-muted underline underline-offset-3 hover:text-ink">
          Open board
        </Link>
      </div>
      <div className="flex flex-wrap items-center gap-6">
        {/* The rows say the same in words. */}
        <svg aria-hidden="true" viewBox="0 0 148 148" className="size-[128px] flex-none">
          <circle cx="74" cy="74" r={RING_RADIUS} fill="none" stroke="var(--color-track)" strokeWidth="18" />
          {parts.map((part) => (
            <circle
              key={part.value}
              cx="74"
              cy="74"
              r={RING_RADIUS}
              fill="none"
              stroke={part.color}
              strokeWidth="18"
              strokeDasharray={`${part.length} ${RING_LENGTH - part.length}`}
              strokeDashoffset={-part.start}
              transform="rotate(-90 74 74)"
            />
          ))}
          <text x="74" y="74" textAnchor="middle" className="fill-ink font-display text-[28px] font-semibold tabular-nums">
            {total}
          </text>
          <text x="74" y="94" textAnchor="middle" className="fill-muted text-[11px]">
            total
          </text>
        </svg>
        <ul className="flex min-w-[150px] flex-1 flex-col">
          {STATUSES.map(({ value, label }) => (
            <li key={value}>
              <Link
                href={statusHref(value)}
                className={`-mx-2 flex items-center gap-[9px] rounded-control px-2 py-1 text-sm no-underline hover:bg-hover hover:text-ink ${byStatus[value] > 0 ? "text-ink" : "text-muted"}`}
              >
                <StatusDot status={value} />
                <span className="flex-1">{label}</span>
                <span className="tabular-nums">{byStatus[value]}</span>
              </Link>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

/** "Best matches this week" (local change): the postings scored in the last seven days that cover the most of what they ask. */
function BestMatches({ matches }: { matches: WeeklyMatches }) {
  return (
    <section aria-labelledby="matches-heading" className={`${card} gap-3 px-6 py-5`}>
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <CardTitle id="matches-heading">Best matches this week</CardTitle>
        <span className="text-meta text-muted">{matches.scored === 0 ? "Nothing scored yet" : plural(matches.scored, "posting scored", "postings scored")}</span>
      </div>
      {matches.top.length === 0 && matches.scored > 0 ? (
        <p className="border-t border-line pt-4 text-sm text-muted">
          This week&apos;s scores came before Dossier counted requirements. Score them again in{" "}
          <Link href="/jobs" className="underline underline-offset-2 hover:text-ink">
            Positions
          </Link>{" "}
          to see the best ones here.
        </p>
      ) : matches.top.length === 0 ? (
        <p className="border-t border-line pt-4 text-sm text-muted">
          Score postings in{" "}
          <Link href="/jobs" className="underline underline-offset-2 hover:text-ink">
            Positions
          </Link>{" "}
          and the best ones show up here.
        </p>
      ) : (
        <ul>
          {matches.top.map((match) => (
            <li key={match.id} className="flex items-center gap-4 border-t border-line py-2.5">
              <span className="w-12 flex-none font-display text-[15px] font-semibold tabular-nums">
                {match.covered}/{match.total}
              </span>
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                {match.url ? (
                  <a href={match.url} target="_blank" rel="noreferrer" className="truncate text-sm font-medium text-ink hover:underline">
                    {match.title}
                  </a>
                ) : (
                  <Link href="/jobs" className="truncate text-sm font-medium text-ink hover:underline">
                    {match.title}
                  </Link>
                )}
                <span className="truncate text-meta text-muted">{[match.company, match.place, match.fit].filter(Boolean).join(" · ")}</span>
              </span>
              <span aria-hidden="true" className="h-1.5 w-[70px] flex-none overflow-hidden rounded-full bg-track">
                <span className="block h-full bg-status-offer" style={{ width: `${(match.covered / match.total) * 100}%` }} />
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** Before the first application: where to begin. */
function Welcome() {
  return (
    <Panel>
      <h2 className="font-display text-section">Welcome to Dossier</h2>
      <p className="text-sm text-muted">
        Start with your profile: your roles, skills and education are what every tailored resume and cover letter is built from.
        Then paste a job posting, and your funnel and next steps will show up here.
      </p>
      <div className="flex flex-wrap items-center gap-4 pt-1">
        <Link href="/profile" className={buttonClassName("secondary")}>
          Fill in your profile
        </Link>
        <Link href="/new?fresh=1" className={buttonClassName("primary", "md", "hover:text-on-primary")}>
          + New application
        </Link>
        <Link href="/welcome" className="text-sm text-muted underline underline-offset-2 hover:text-ink">
          Open the setup guide
        </Link>
      </div>
    </Panel>
  );
}

function Panel({ children }: { children: ReactNode }) {
  return <div className={`${card} items-start gap-3 p-7`}>{children}</div>;
}
