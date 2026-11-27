import "server-only";

import { parse, type HTMLElement } from "node-html-parser";

import { countryName } from "@/lib/job-search/countries";
import { jobSearchError } from "@/lib/job-search/errors";
import { POSTED_WITHIN, type FoundPosting, type SearchPage, type SearchQuery } from "@/lib/job-search/search";

import type { PortalAdapter } from "../engine";
import { BROWSER_USER_AGENT, hasKeywords, htmlText, lineText, requestPage } from "./request";

// LinkedIn's public job search, the pages it shows visitors who aren't
// signed in (local change, ported from the job source of 1.13): free and
// without a key, but not an API, so it's read in code instead of a config.
// The cards only have the title, company, place and date, so the posting's
// text comes from its guest page when it's selected. LinkedIn can change
// these pages or turn the requests away at any time.

export const LINKEDIN = "LINKEDIN";

const BASE = "https://www.linkedin.com/jobs-guest/jobs/api";
const PAGE_SIZE = 10;
const KM_PER_MILE = 1.609;

const HEADERS = { "user-agent": BROWSER_USER_AGENT, "accept-language": "en-US,en;q=0.9", accept: "text/html" };

type Context = { baseUrl?: string; signal?: AbortSignal };

const text = (card: HTMLElement, selector: string) => lineText(card.querySelector(selector)?.text);

export function postingFromCard(card: HTMLElement): FoundPosting | null {
  const id = /urn:li:jobPosting:(\d+)/.exec(card.getAttribute("data-entity-urn") ?? "")?.[1];
  const title = text(card, ".base-search-card__title");
  if (!id || !title) return null;
  const posted = Date.parse(card.querySelector("time")?.getAttribute("datetime") ?? "");
  return {
    source: LINKEDIN,
    externalId: id,
    title: title.slice(0, 500),
    company: text(card, ".base-search-card__subtitle").slice(0, 300),
    place: text(card, ".job-search-card__location").slice(0, 300),
    remote: null,
    salary: text(card, ".job-search-card__salary-info").slice(0, 200),
    postedAt: Number.isNaN(posted) ? null : new Date(posted).toISOString(),
    url: `https://www.linkedin.com/jobs/view/${id}/`,
    via: "",
    description: "",
    complete: false,
  };
}

export function searchUrl(query: SearchQuery, start: number, baseUrl?: string): URL {
  const url = new URL(`${baseUrl ?? BASE}/seeMoreJobPostings/search`);
  url.searchParams.set("keywords", query.keywords);
  const country = query.country ? countryName(query.country) : "";
  url.searchParams.set("location", [query.place, country].filter(Boolean).join(", ") || "Worldwide");
  if (query.place && query.radiusKm) url.searchParams.set("distance", String(Math.round(query.radiusKm / KM_PER_MILE)));
  // 2 is "Remote" in its "On-site/remote" filter.
  if (query.remoteOnly) url.searchParams.set("f_WT", "2");
  const days = POSTED_WITHIN.find((option) => option.value === query.postedWithin)?.days;
  if (days) url.searchParams.set("f_TPR", `r${days * 24 * 60 * 60}`);
  if (start > 0) url.searchParams.set("start", String(start));
  return url;
}

async function searchPage(query: SearchQuery, next: string | null, context: Context = {}): Promise<SearchPage> {
  const start = next?.startsWith("start:") ? Math.max(0, Number(next.slice("start:".length)) || 0) : 0;
  const url = searchUrl(query, start, context.baseUrl);
  const page = parse(await requestPage(LINKEDIN, url, { headers: HEADERS, signal: context.signal }));
  const cards = page.querySelectorAll("[data-entity-urn]");
  // A page past the last one is empty; one without cards but with content is a page Dossier doesn't know.
  if (cards.length === 0 && page.querySelectorAll("li").length > 0) throw jobSearchError("changed", LINKEDIN, { detail: `${url.pathname}: no job cards` });

  const seen = new Set<string>();
  const postings: FoundPosting[] = [];
  for (const card of cards) {
    const posting = postingFromCard(card);
    if (!posting || seen.has(posting.externalId)) continue;
    seen.add(posting.externalId);
    postings.push(posting);
  }
  if (!(await realMatches(query.keywords, postings, context))) return { postings: [], next: null };
  return { postings, next: cards.length >= PAGE_SIZE ? `start:${start + cards.length}` : null };
}

// When it has few real matches, LinkedIn's guest search drops the keywords
// and fills the page with unrelated postings ("jamf" in Mexico gives a page
// of Salesforce roles that never mention Jamf), still claiming 1,000+
// results. A page counts as real when a card has the keywords in its title
// or company, or else when one of the first postings has them in its text;
// those texts are kept, so opening them costs nothing later. When the check
// can't be made (LinkedIn turns the request away), the page stays.
const SAMPLE = 2;

async function realMatches(keywords: string, postings: FoundPosting[], context: Context): Promise<boolean> {
  if (postings.length === 0 || postings.some((posting) => hasKeywords(keywords, [posting.title, posting.company]))) return true;
  let read = 0;
  for (const posting of postings.slice(0, SAMPLE)) {
    let description: string | null;
    try {
      description = await postingText(posting.externalId, context);
    } catch {
      return true;
    }
    // No text is a page Dossier can't read (LinkedIn answers a bot check instead), so it proves nothing.
    if (!description) continue;
    read++;
    posting.description = description;
    posting.complete = true;
    if (hasKeywords(keywords, [posting.title, posting.company, description])) return true;
  }
  return read === 0;
}

/** The posting's guest page, which holds its whole text. */
async function postingText(externalId: string, context: Context): Promise<string | null> {
  const url = new URL(`${context.baseUrl ?? BASE}/jobPosting/${encodeURIComponent(externalId)}`);
  const page = parse(await requestPage(LINKEDIN, url, { headers: HEADERS, signal: context.signal }));
  const description = page.querySelector(".show-more-less-html__markup") ?? page.querySelector(".description__text");
  return htmlText(description?.innerHTML).slice(0, 100_000) || null;
}

export const linkedinAdapter: PortalAdapter = {
  id: LINKEDIN,
  search: (query, _fields, next, context) => searchPage(query, next, context),
  details: (posting, _fields, context) => postingText(posting.externalId, context ?? {}),
  test: async (_fields, context) => {
    await searchPage({ keywords: "developer", place: "", country: "us", radiusKm: null, remoteOnly: false, postedWithin: "any" }, null, context);
  },
};
