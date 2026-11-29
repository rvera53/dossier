import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { DashboardFigures } from "@/lib/dashboard";

import { rememberQuietDays } from "./actions";
import { Dashboard } from "./dashboard";

const router = vi.hoisted(() => ({ replace: vi.fn(), refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router, usePathname: () => null, useSearchParams: () => new URLSearchParams() }));
vi.mock("./actions", () => ({ rememberDashboardPeriod: vi.fn(), rememberQuietDays: vi.fn(async () => ({ ok: true, data: null })) }));
vi.mock("@/components/toast", () => ({ toast: vi.fn(), toastResult: (result: unknown) => result }));

const figures: DashboardFigures = {
  total: 9,
  byStatus: { DRAFT: 2, SENT: 2, SCREENING: 1, INTERVIEW: 1, OFFER: 1, ACCEPTED: 0, REJECTED: 1, DECLINED: 1 },
  funnel: [
    { stage: "SENT", count: 7, conversion: null, stopped: { open: 2, rejected: 0, declined: 0, archived: 0 } },
    { stage: "SCREENING", count: 5, conversion: 71, stopped: { open: 1, rejected: 1, declined: 0, archived: 0 } },
    { stage: "INTERVIEW", count: 3, conversion: 60, stopped: { open: 1, rejected: 0, declined: 0, archived: 0 } },
    { stage: "OFFER", count: 2, conversion: 67, stopped: { open: 1, rejected: 0, declined: 1, archived: 0 } },
    { stage: "ACCEPTED", count: 0, conversion: 0, stopped: { open: 0, rejected: 0, declined: 0, archived: 0 } },
  ],
  sent: 7,
  heardBack: 5,
  heardBackPercent: 71,
  reachedInterview: 3,
  needsYou: [
    { id: "brightline", company: "Brightline Transit", role: "Senior Service Designer", status: "DRAFT", reason: "Still a draft.", due: "apply by Thu 1 Oct", soon: true, action: "Finish draft", priority: "medium" },
    { id: "oaken", company: "Oaken Studio", role: "Design Systems Lead", status: "OFFER", reason: "An offer is waiting on your decision.", due: null, soon: false, action: "Review offer", priority: "high" },
  ],
  weeks: [],
  overall: { sent: 7, heardBack: 5 },
};
const props = { figures, firstName: "Jane", period: "afternoon" as const, empty: false };

afterEach(() => vi.useRealTimers());

describe("the dashboard (E9-7)", () => {
  it("dates the day, greets by the local time and says what needs you this week (E28-1)", () => {
    vi.useFakeTimers({ now: new Date(2026, 8, 28, 9), toFake: ["Date"] });
    render(<Dashboard {...props} today="Monday, 28 September" />);
    expect(screen.getByText("Monday, 28 September")).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1, name: "Good morning, Jane" })).toBeInTheDocument();
    // One of the two items is due this week.
    expect(screen.getByText(/^7 sent, 5 heard back\./)).toHaveTextContent("7 sent, 5 heard back. 1 thing needs you this week.");
    expect(screen.getByText("1 thing needs you this week.").tagName).toBe("STRONG");
    // The sidebar's is the only one in a page bar (E27-7).
    expect(screen.queryByRole("link", { name: "+ New application" })).not.toBeInTheDocument();
    expect(document.cookie).toMatch(/dossier-tz=/);
  });

  it("puts today's note at the very top, unless it's hidden for today (E28-6)", () => {
    const { rerender } = render(<Dashboard {...props} note={{ text: "Rest is part of the work.", rewritesLeft: 3 }} />);
    const note = screen.getByRole("region", { name: "Today's note" });
    expect(note.compareDocumentPosition(screen.getByRole("heading", { level: 1 })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    rerender(<Dashboard {...props} note="hidden" />);
    expect(screen.queryByRole("region", { name: "Today's note" })).not.toBeInTheDocument();
  });

  it("encourages before anything was sent, and says when nothing needs you", () => {
    const { rerender } = render(<Dashboard {...props} figures={{ ...figures, overall: { sent: 0, heardBack: 0 }, needsYou: [] }} />);
    expect(screen.getByText(/^Nothing sent yet\./)).toHaveTextContent("Nothing sent yet. Nothing needs you this week.");
    rerender(<Dashboard {...props} empty figures={{ ...figures, overall: { sent: 0, heardBack: 0 }, needsYou: [] }} />);
    expect(screen.getByText(/^Nothing sent yet\./)).toHaveTextContent("Nothing sent yet. Your first application is only a paste away.");
  });

  it("scopes only the left zone by the period; the header and this week stay (E28-1)", () => {
    render(<Dashboard {...props} range="30d" figures={{ ...figures, sent: 2, heardBack: 1 }} />);
    // The header counts all time.
    expect(screen.getByText(/^7 sent, 5 heard back\./)).toBeInTheDocument();
    const search = screen.getByRole("region", { name: "Your search so far" });
    expect(within(search).getByRole("radiogroup", { name: "Period" })).toBeInTheDocument();
    expect(within(search).getByRole("radio", { name: "Last 30 days" })).toBeChecked();
    expect(within(search).getByRole("region", { name: "Your funnel" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "This week · not affected by the period" })).toBeInTheDocument();
    // Needs you is about now, under both zones (local change).
    expect(within(search).queryByRole("region", { name: "Needs you" })).not.toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Needs you" })).toBeInTheDocument();
  });

  it("shows the key figures as tiles (local change)", () => {
    render(<Dashboard {...props} />);
    const tiles = screen.getByRole("region", { name: "Key figures" });
    expect(within(tiles).getAllByRole("term").map((term) => term.textContent)).toEqual(["Applications", "Sent", "Heard back", "Reached interview", "Offers"]);
    expect(within(tiles).getAllByRole("definition").map((value) => value.textContent)).toEqual([
      "9",
      "2 still drafts",
      "7",
      "Everything you've sent",
      "71%",
      "5 of 7 sent",
      "3",
      "Interviews and beyond",
      "2",
      "Offers and beyond",
    ]);
  });

  it("shows the funnel as bars with its notes, in words", () => {
    render(<Dashboard {...props} />);
    const funnel = screen.getByRole("region", { name: "Your funnel" });
    expect(within(funnel).getAllByRole("listitem").map((step) => step.textContent)).toEqual([
      "Sent7Everything you've sent",
      "Screening571% of sent",
      "Interview360% of screening",
      "Offer267% of interview",
      "Accepted0None yet",
    ]);
  });

  it("breaks down where things stand, each status opening its list, with a link to the board (E28-3)", () => {
    render(<Dashboard {...props} />);
    const standing = screen.getByRole("region", { name: "Where things stand" });
    expect(within(standing).getByRole("link", { name: "Open board" })).toHaveAttribute("href", "/applications?view=board");
    const accepted = within(standing).getByRole("link", { name: /^Accepted/ });
    expect(accepted).toHaveTextContent("Accepted0");
    expect(accepted).toHaveClass("text-muted");
    expect(accepted).toHaveAttribute("href", "/applications?status=accepted");
    expect(within(standing).getByRole("link", { name: /^Sent/ })).toHaveAttribute("href", "/applications?status=sent");
  });

  it("lists what needs you as a table with its priority, each row's button opening its application (E28-4, local change)", () => {
    render(<Dashboard {...props} />);
    const needs = screen.getByRole("region", { name: "Needs you" });
    expect(within(within(needs).getByRole("list", { name: "By priority" })).getAllByRole("listitem").map((item) => item.textContent)).toEqual([
      "High 1",
      "Medium 1",
      "Low 0",
    ]);
    const [, draft, offer] = within(needs).getAllByRole("row");
    expect(within(draft).getAllByRole("cell").map((cell) => cell.textContent)).toEqual([
      "Medium",
      "Senior Service DesignerBrightline Transit",
      "Draft",
      "Still a draft.",
      "apply by Thu 1 Oct",
      "Finish draft for Brightline Transit, Senior Service Designer",
    ]);
    expect(within(draft).getByText("apply by Thu 1 Oct")).toHaveClass("text-warning");
    expect(within(draft).getByRole("link", { name: "Finish draft for Brightline Transit, Senior Service Designer" })).toHaveAttribute("href", "/applications/brightline");
    expect(within(offer).getByRole("link", { name: /^Review offer/ })).toHaveAttribute("href", "/applications/oaken");
    expect(within(offer).getAllByRole("cell")[4]).toHaveTextContent("No date");
  });

  it("opens a reply on the Conversation tab", () => {
    const reply = { id: "meridian", company: "Meridian Bank", role: "Product Designer", status: "SENT" as const, reason: "A reply is waiting: Invites you to a call.", due: null, soon: true, action: "Answer" as const, tab: "conversation" as const, priority: "high" as const };
    render(<Dashboard {...props} figures={{ ...figures, needsYou: [reply] }} />);
    expect(screen.getByRole("link", { name: /^Answer/ })).toHaveAttribute("href", "/applications/meridian?tab=conversation");
  });

  it("shows eight rows, then the rest on Show all", async () => {
    const many = Array.from({ length: 10 }, (_, index) => ({ ...figures.needsYou[1], id: `offer-${index}`, company: `Company ${index}` }));
    render(<Dashboard {...props} figures={{ ...figures, needsYou: many }} />);
    const needs = screen.getByRole("region", { name: "Needs you" });
    // The header row and one per item.
    expect(within(needs).getAllByRole("row")).toHaveLength(9);
    await userEvent.click(within(needs).getByRole("button", { name: "Show all 10" }));
    expect(within(needs).getAllByRole("row")).toHaveLength(11);
    await userEvent.click(within(needs).getByRole("button", { name: "Show fewer" }));
    expect(within(needs).getAllByRole("row")).toHaveLength(9);
  });

  it("sets how long without news before a follow-up is suggested (E9-9)", async () => {
    const user = userEvent.setup();
    render(<Dashboard {...props} quietDays={7} />);
    const threshold = within(screen.getByRole("region", { name: "Needs you" })).getByLabelText("Suggest a follow-up after");
    expect(threshold).toHaveValue("7");
    expect(within(threshold).getAllByRole("option").map((option) => option.textContent)).toEqual([
      "3 days",
      "5 days",
      "7 days",
      "10 days",
      "14 days",
      "21 days",
      "30 days",
    ]);
    await user.selectOptions(threshold, "14");
    expect(rememberQuietDays).toHaveBeenCalledWith({ days: 14 });
    await waitFor(() => expect(router.refresh).toHaveBeenCalled());
  });

  it("keeps a threshold that isn't one of the choices", () => {
    render(<Dashboard {...props} quietDays={8} />);
    expect(screen.getByLabelText("Suggest a follow-up after")).toHaveValue("8");
  });

  it("is all caught up when nothing needs you", () => {
    render(<Dashboard {...props} figures={{ ...figures, needsYou: [] }} />);
    expect(screen.getByText("All caught up. Nice.")).toBeInTheDocument();
  });

  it("shows the week's best matches by what they cover, linking to each posting (local change)", () => {
    const matches = {
      scored: 21,
      top: [
        { id: "p1", title: "Senior IT Support Engineer", company: "Zable", place: "Mexico City", url: "https://example.org/zable", covered: 5, total: 7, fit: "Strong fit" },
        { id: "p2", title: "Sr MDM Engineer", company: "Unisys", place: "", url: "", covered: 3, total: 6, fit: "Good fit" },
      ],
    };
    render(<Dashboard {...props} matches={matches} />);
    const region = screen.getByRole("region", { name: "Best matches this week" });
    expect(within(region).getByText("21 postings scored")).toBeInTheDocument();
    expect(within(region).getAllByRole("listitem").map((item) => item.textContent)).toEqual(["5/7Senior IT Support EngineerZable · Mexico City · Strong fit", "3/6Sr MDM EngineerUnisys · Good fit"]);
    expect(within(region).getByRole("link", { name: "Senior IT Support Engineer" })).toHaveAttribute("href", "https://example.org/zable");
    expect(within(region).getByRole("link", { name: "Sr MDM Engineer" })).toHaveAttribute("href", "/jobs");
  });

  it("says the week's scores need scoring again when none count requirements (local change)", () => {
    render(<Dashboard {...props} matches={{ scored: 35, top: [] }} />);
    const region = screen.getByRole("region", { name: "Best matches this week" });
    expect(within(region).getByText("35 postings scored")).toBeInTheDocument();
    expect(within(region).getByText(/came before Dossier counted requirements/)).toBeInTheDocument();
  });

  it("says Now for what's due without a date, such as an interview to report on", () => {
    const update = { ...figures.needsYou[0], id: "kestrel", action: "Update" as const, due: null, soon: true, reason: "Your interview was on Thu 29 Oct. How did it go?" };
    render(<Dashboard {...props} figures={{ ...figures, needsYou: [update] }} />);
    const [, row] = within(screen.getByRole("region", { name: "Needs you" })).getAllByRole("row");
    expect(within(row).getAllByRole("cell")[4]).toHaveTextContent("Now");
  });

  it("points to Positions before anything was scored this week", () => {
    render(<Dashboard {...props} matches={{ scored: 0, top: [] }} />);
    const region = screen.getByRole("region", { name: "Best matches this week" });
    expect(within(region).getByText("Nothing scored yet")).toBeInTheDocument();
    expect(within(region).getByRole("link", { name: "Positions" })).toHaveAttribute("href", "/jobs");
  });

  it("welcomes a new user", () => {
    render(<Dashboard {...props} empty figures={{ ...figures, sent: 0 }} />);
    expect(screen.getByRole("heading", { name: "Welcome to Dossier" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Fill in your profile" })).toHaveAttribute("href", "/profile");
    expect(screen.queryByRole("region", { name: "Your funnel" })).not.toBeInTheDocument();
  });

  it("shows the calendar after the cards, outside the time filter (E15-6)", () => {
    const calendar = <section aria-label="Calendar" />;
    const { rerender } = render(<Dashboard {...props} calendar={calendar} />);
    const region = screen.getByRole("region", { name: "Calendar" });
    // In this week's column, with Needs you under both zones (local change).
    expect(within(screen.getByRole("region", { name: "This week · not affected by the period" })).getByRole("region", { name: "Calendar" })).toBe(region);
    expect(region.compareDocumentPosition(screen.getByRole("region", { name: "Needs you" })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // Not among the cards, which dim while another period loads.
    expect(screen.getByRole("region", { name: "Your funnel" }).parentElement!.contains(region)).toBe(false);
    // A new user has the calendar too.
    rerender(<Dashboard {...props} empty calendar={calendar} />);
    expect(screen.getByRole("region", { name: "Calendar" })).toBeInTheDocument();
  });
});
