import Link from "next/link";
import type { ReactNode } from "react";

import { PageHeader } from "@/components/page-header";
import { buttonClassName } from "@/components/ui/button";
import { StatusDot } from "@/components/ui/status-dot";
import type { ApplicationStatus } from "@/generated/prisma/enums";
import {
  ATTENTION_PRIORITIES,
  DASHBOARD_PERIODS,
  DEFAULT_QUIET_DAYS,
  type AttentionPriority,
  type DashboardFigures,
  type DashboardPeriod,
  type WeeklyMatches,
} from "@/lib/dashboard";
import type { DayPeriod } from "@/lib/greeting";
import { STATUSES, statusInfo } from "@/lib/status";

import { ActivityChart } from "./activity-chart";
import { Greeting } from "./greeting";
import { PeriodFilter, PeriodScoped } from "./period-filter";
import { QuietDays } from "./quiet-days";

const card = "flex flex-col rounded-panel border border-line-card bg-card";
const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

/**
 * The dashboard (DSH-1 to DSH-6), laid out like a monitoring console (local
 * change): key figures, where things stand, the weeks and the funnel, what
 * needs attention by priority, the week's best matches, and the calendar.
 */
export function Dashboard({
  figures,
  firstName,
  period,
  range = "all",
  quietDays = DEFAULT_QUIET_DAYS,
  empty,
  calendar,
  matches,
}: {
  figures: DashboardFigures;
  firstName: string;
  period: DayPeriod;
  /** The time filter (E9-8). */
  range?: DashboardPeriod;
  /** Days without news before a follow-up is suggested (E9-9). */
  quietDays?: number;
  /** No applications at all yet. */
  empty: boolean;
  /** The week's scored postings (local change); the time filter doesn't scope them. */
  matches?: WeeklyMatches;
  /** The calendar (E15-6), which the time filter doesn't scope. */
  calendar?: ReactNode;
}) {
  const { sent, heardBack } = figures;
  // The summary follows the time filter, so it says which period it covers.
  const within = range === "all" ? null : DASHBOARD_PERIODS.find((entry) => entry.value === range)?.label.toLowerCase();
  return (
    <>
      <PageHeader
        title={<Greeting name={firstName} serverPeriod={period} />}
        description={
          sent > 0
            ? `${within ? `In the ${within} you've` : "You've"} sent ${plural(sent, "application", "applications")} and heard back from ${heardBack}. That's a solid run. Keep it going.`
            : within
              ? `Nothing sent in the ${within}. Your next application is only a paste away.`
              : "Nothing sent yet. Your first application is only a paste away."
        }
        actions={
          <Link href="/new?fresh=1" className={buttonClassName("primary", "md", "hover:text-on-primary")}>
            + New application
          </Link>
        }
      />

      {empty ? (
        <Columns calendar={calendar}>
          <Welcome />
        </Columns>
      ) : (
        <PeriodFilter period={range}>
          <Columns calendar={calendar}>
            <div className="flex min-w-0 flex-col gap-5">
              <PeriodScoped className="grid max-w-[1200px] grid-cols-[repeat(auto-fit,minmax(min(100%,320px),1fr))] items-start gap-5">
                <KeyFigures figures={figures} />
                <WhereThingsStand byStatus={figures.byStatus} />
                <Funnel figures={figures} />
                <ActivityChart weeks={figures.weeks} />
                <NeedsAttention items={figures.attention} quietDays={quietDays} />
              </PeriodScoped>
              {matches && <BestMatches matches={matches} />}
            </div>
          </Columns>
        </PeriodFilter>
      )}
    </>
  );
}

/**
 * The cards, with the calendar beside them where there's room for both.
 * Where there isn't, it comes after them, as wide as one card.
 */
function Columns({ calendar, children }: { calendar?: ReactNode; children: ReactNode }) {
  return (
    <div className="@container px-10 pb-[72px]">
      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-5 @min-[1240px]:grid-cols-[minmax(0,1200px)_400px]">
        {children}
        {calendar && <div className="min-w-0 @min-[780px]:max-w-[calc(50%-10px)] @min-[1240px]:max-w-none">{calendar}</div>}
      </div>
    </div>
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

/** The key figures as tiles across the top, each with its status color. */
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
    <section aria-label="Key figures" className="col-span-full">
      <dl className="grid grid-cols-[repeat(auto-fit,minmax(170px,1fr))] gap-4">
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

const RING_RADIUS = 54;
const RING_LENGTH = 2 * Math.PI * RING_RADIUS;
/** The gap between the ring's parts, in the ring's units. */
const RING_GAP = 2;

/** "Where things stand" (DSH-4): every application by its status now, as a ring with its legend. */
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
        {/* The legend says the same in words. */}
        <svg aria-hidden="true" viewBox="0 0 148 148" className="size-[136px] flex-none">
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
        <ul className="grid min-w-[150px] flex-1 grid-cols-1 gap-y-0.5">
          {STATUSES.map(({ value, label }) => (
            <li key={value} className={`flex items-center gap-[9px] py-1 text-sm ${byStatus[value] > 0 ? "text-ink" : "text-muted"}`}>
              <StatusDot status={value} />
              <span className="flex-1">{label}</span>
              <span className="tabular-nums">{byStatus[value]}</span>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

/** "Your funnel" (DSH-2): how far every sent application got, closed ones included, as bars against what was sent. */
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

const PRIORITY: Record<AttentionPriority, { label: string; dot: string; pill: string }> = {
  high: { label: "High", dot: "bg-error", pill: "bg-danger-surface text-error-strong" },
  medium: { label: "Medium", dot: "bg-warning", pill: "bg-warning-surface text-warning" },
  low: { label: "Low", dot: "bg-faint", pill: "bg-track text-muted" },
};

/** "Needs attention" (DSH-5): what wants doing, as a table with a priority column, like a console's alerts. */
function NeedsAttention({ items, quietDays }: { items: DashboardFigures["attention"]; quietDays: number }) {
  const counts = ATTENTION_PRIORITIES.map((priority) => ({ priority, count: items.filter((item) => item.priority === priority).length }));
  return (
    <section aria-labelledby="attention-heading" className={`${card} col-span-full`}>
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-6 py-4">
        <div className="flex flex-col gap-1">
          <CardTitle id="attention-heading">Needs attention</CardTitle>
          <p className="text-meta text-muted">By priority, then by what&apos;s most pressing.</p>
        </div>
        {items.length > 0 && (
          <ul aria-label="By priority" className="flex flex-wrap gap-2">
            {counts.map(({ priority, count }) => (
              <li key={priority} className="flex items-center gap-1.5 rounded-full border border-line-field px-2.5 py-1 text-meta">
                <span aria-hidden="true" className={`size-[7px] rounded-full ${PRIORITY[priority].dot}`} />
                {PRIORITY[priority].label} {count}
              </li>
            ))}
          </ul>
        )}
      </div>
      {items.length === 0 ? (
        <p className="px-6 py-5 text-sm text-muted">All caught up. Nice.</p>
      ) : (
        <div className="overflow-x-auto scrollbar-subtle">
          <table className="w-full min-w-[720px] border-collapse text-control">
            <thead>
              <tr className="text-left text-xs tracking-[0.06em] text-muted uppercase">
                <th scope="col" className="px-6 py-2.5 font-medium">Priority</th>
                <th scope="col" className="px-3 py-2.5 font-medium">Application</th>
                <th scope="col" className="px-3 py-2.5 font-medium">Status</th>
                <th scope="col" className="px-3 py-2.5 font-medium">Why</th>
                <th scope="col" className="px-3 py-2.5 text-right font-medium">Quiet</th>
                <th scope="col" className="px-6 py-2.5 font-medium">
                  <span className="sr-only">Action</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => {
                const priority = PRIORITY[item.priority];
                const href = `/applications/${item.id}${item.tab ? `?tab=${item.tab}` : ""}`;
                return (
                  <tr key={item.id} className="border-t border-line align-top hover:bg-hover">
                    <td className="px-6 py-3">
                      <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-[3px] text-xs font-medium ${priority.pill}`}>
                        <span aria-hidden="true" className={`size-[7px] rounded-full ${priority.dot}`} />
                        {priority.label}
                      </span>
                    </td>
                    <td className="px-3 py-3">
                      <Link href={href} className="flex flex-col gap-0.5 text-ink hover:underline">
                        <span className="font-medium">
                          {item.role}
                          {item.soon && <span className="ml-2 rounded-[6px] bg-warning-surface px-2 py-[3px] align-[1px] text-xs font-normal text-warning">Soon</span>}
                        </span>
                        {item.company && <span className="text-meta text-muted">{item.company}</span>}
                      </Link>
                    </td>
                    <td className="px-3 py-3 whitespace-nowrap">
                      <span className="inline-flex items-center gap-2">
                        <StatusDot status={item.status} />
                        {statusInfo(item.status).label}
                      </span>
                    </td>
                    <td className="max-w-[360px] px-3 py-3 text-muted">{item.reason}</td>
                    <td className="px-3 py-3 text-right whitespace-nowrap tabular-nums">{item.quietFor}d</td>
                    <td className="px-6 py-3 text-right">
                      <Link
                        href={href}
                        aria-label={`${item.action}: ${[item.company, item.role].filter(Boolean).join(", ")}`}
                        className="inline-block rounded-control border border-line-control px-3 py-1.5 text-meta whitespace-nowrap text-ink hover:bg-hover"
                      >
                        {item.action}
                      </Link>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <div className="px-6">
        <QuietDays days={quietDays} />
      </div>
    </section>
  );
}

/** "Best matches this week" (local change): the best postings scored in the last seven days. */
function BestMatches({ matches }: { matches: WeeklyMatches }) {
  return (
    <section aria-labelledby="matches-heading" className={`${card} max-w-[1200px] gap-3 px-6 py-5`}>
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <CardTitle id="matches-heading">Best matches this week</CardTitle>
        <span className="text-meta text-muted">{matches.scored === 0 ? "Nothing scored yet" : plural(matches.scored, "posting scored", "postings scored")}</span>
      </div>
      {matches.top.length === 0 ? (
        <p className="border-t border-line pt-4 text-sm text-muted">
          Score postings in <Link href="/jobs" className="underline underline-offset-2 hover:text-ink">Find jobs</Link> and the best ones show up here.
        </p>
      ) : (
        <ul>
          {matches.top.map((match) => (
            <li key={match.id} className="flex items-center gap-4 border-t border-line py-2.5">
              <span className="w-9 font-display text-[17px] font-semibold tabular-nums">{match.score}</span>
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                {match.url ? (
                  <a href={match.url} target="_blank" rel="noreferrer" className="truncate text-sm font-medium text-ink hover:underline">
                    {match.title}
                  </a>
                ) : (
                  <span className="truncate text-sm font-medium">{match.title}</span>
                )}
                <span className="truncate text-meta text-muted">{[match.company, match.place].filter(Boolean).join(" · ")}</span>
              </span>
              <span aria-hidden="true" className="h-1.5 w-[90px] flex-none overflow-hidden rounded-full bg-track">
                <span className="block h-full bg-status-offer" style={{ width: `${match.score}%` }} />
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
  return <div className={`${card} max-w-[640px] items-start gap-3 p-7`}>{children}</div>;
}
