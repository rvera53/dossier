"use client";

import Link from "next/link";
import { useState } from "react";

import { buttonClassName } from "@/components/ui/button";
import { StatusDot } from "@/components/ui/status-dot";
import { cn } from "@/lib/cn";
import { NEEDS_YOU_PRIORITIES, type NeedsYouItem, type NeedsYouPriority } from "@/lib/dashboard";
import { statusInfo } from "@/lib/status";

import { QuietDays } from "./quiet-days";

/** Where a row's button goes: the right tab, and the work its click starts (U3), e.g. Prepare's checklist. */
export function needsYouHref(item: Pick<NeedsYouItem, "id" | "tab" | "action">): string {
  const query = new URLSearchParams();
  if (item.tab) query.set("tab", item.tab);
  if (item.action === "Follow up") query.set("tab", "email");
  if (item.action === "Prepare") query.set("start", "prepare");
  if (item.action === "Follow up") query.set("start", "follow-up");
  const text = query.toString();
  return `/applications/${item.id}${text ? `?${text}` : ""}`;
}

/** Rows shown before "Show all" (decided 16 November 2026, DB1; more in the console's table, local change). */
const NEEDS_YOU_LIMIT = 8;

const PRIORITY: Record<NeedsYouPriority, { label: string; dot: string; pill: string }> = {
  high: { label: "High", dot: "bg-error", pill: "bg-danger-surface text-error-strong" },
  medium: { label: "Medium", dot: "bg-warning", pill: "bg-warning-surface text-warning" },
  low: { label: "Low", dot: "bg-faint", pill: "bg-track text-muted" },
};

/**
 * Needs you (E28-4, renamed from "Worth a look"), as a console's alerts
 * (local change): a table with a priority column, what waits on you first,
 * then what's due this week, soonest on top, then what has no date. Each
 * row's button opens its application on the right tab.
 */
export function NeedsYou({ items, quietDays }: { items: NeedsYouItem[]; quietDays: number }) {
  const [all, setAll] = useState(false);
  const shown = all ? items : items.slice(0, NEEDS_YOU_LIMIT);
  const counts = NEEDS_YOU_PRIORITIES.map((priority) => ({ priority, count: items.filter((item) => item.priority === priority).length }));
  return (
    <section aria-labelledby="needs-heading" className="flex flex-col rounded-panel border border-line-card bg-card">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-6 py-4">
        <div className="flex flex-col gap-1">
          <h2 id="needs-heading" className="font-display text-[15px] font-semibold tracking-[-0.01em]">
            Needs you
          </h2>
          <p className="text-meta text-muted">By priority, then what&apos;s due first.</p>
        </div>
        {items.length > 0 && (
          <ul aria-label="By priority" className="flex flex-wrap gap-2">
            {counts.map(({ priority, count }) => (
              <li key={priority} className="flex items-center gap-1.5 rounded-full border border-line-field px-2.5 py-1 text-meta">
                <span aria-hidden="true" className={cn("size-[7px] rounded-full", PRIORITY[priority].dot)} />
                {PRIORITY[priority].label} {count}
              </li>
            ))}
          </ul>
        )}
      </div>
      {items.length === 0 ? (
        <p className="px-6 py-5 text-sm text-muted">All caught up. Nice.</p>
      ) : (
        <div className="scrollbar-subtle overflow-x-auto">
          <table className="w-full min-w-[720px] border-collapse text-control">
            <thead>
              <tr className="text-left text-xs tracking-[0.06em] text-muted uppercase">
                <th scope="col" className="px-6 py-2.5 font-medium">Priority</th>
                <th scope="col" className="px-3 py-2.5 font-medium">Application</th>
                <th scope="col" className="px-3 py-2.5 font-medium">Status</th>
                <th scope="col" className="px-3 py-2.5 font-medium">Why</th>
                <th scope="col" className="px-3 py-2.5 font-medium">Due</th>
                <th scope="col" className="px-6 py-2.5 font-medium">
                  <span className="sr-only">Next step</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {shown.map((item) => {
                const priority = PRIORITY[item.priority];
                return (
                  <tr key={item.id} className="border-t border-line align-top hover:bg-hover">
                    <td className="px-6 py-3">
                      <span className={cn("inline-flex items-center gap-1.5 rounded-full px-2.5 py-[3px] text-xs font-medium", priority.pill)}>
                        <span aria-hidden="true" className={cn("size-[7px] rounded-full", priority.dot)} />
                        {priority.label}
                      </span>
                    </td>
                    <td className="px-3 py-3">
                      <span className="flex flex-col gap-0.5">
                        <span className="font-medium">{item.role || item.company}</span>
                        {item.company && item.role && <span className="text-meta text-muted">{item.company}</span>}
                      </span>
                    </td>
                    <td className="px-3 py-3 whitespace-nowrap">
                      <span className="inline-flex items-center gap-2">
                        <StatusDot status={item.status} />
                        {statusInfo(item.status).label}
                      </span>
                    </td>
                    <td className="max-w-[360px] px-3 py-3 text-muted">{item.reason}</td>
                    <td className={cn("px-3 py-3 whitespace-nowrap", item.soon ? "text-warning" : "text-muted")}>{item.due ?? (item.soon ? "Now" : "No date")}</td>
                    <td className="px-6 py-3 text-right">
                      <Link href={needsYouHref(item)} className={buttonClassName("secondary", "sm", "whitespace-nowrap")}>
                        {item.action} <span className="sr-only">for {[item.company, item.role].filter(Boolean).join(", ")}</span>
                      </Link>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {items.length > NEEDS_YOU_LIMIT && (
        <button type="button" onClick={() => setAll(!all)} className="self-start px-6 py-2 text-meta text-muted underline underline-offset-3 hover:text-ink">
          {all ? "Show fewer" : `Show all ${items.length}`}
        </button>
      )}
      <div className="px-6 pb-2">
        <QuietDays days={quietDays} />
      </div>
    </section>
  );
}
