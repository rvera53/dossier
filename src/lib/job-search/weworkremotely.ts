import "server-only";

import { parse } from "node-html-parser";

import type { JobSourceAdapter, RequestContext } from "./adapter";
import { jobSearchError } from "./errors";
import { BROWSER_USER_AGENT, requestText } from "./http";
import { postedInTime, safeLink, type FoundPosting, type SearchPage, type SearchQuery } from "./search";
import { htmlText, matchesKeywords, plainText } from "./text";

// We Work Remotely: remote jobs from its public RSS feeds, free and without
// a key, with the whole posting. The feeds can't be searched, so Dossier
// reads its latest postings and the sysadmin ones and filters them itself,
// all in one page.

const BASE = "https://weworkremotely.com";
const FEEDS = ["/remote-jobs.rss", "/categories/remote-devops-sysadmin-jobs.rss"] as const;

/** A tag's text in an RSS item, entities decoded once; CDATA kept as it is. */
function field(item: string, tag: string): string {
  const match = new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`).exec(item);
  if (!match) return "";
  const value = match[1].trim();
  const cdata = /^<!\[CDATA\[([\s\S]*)\]\]>$/.exec(value);
  return cdata ? cdata[1] : parse(value).text;
}

/** The feed's items, each as its own XML. */
const itemsOf = (feed: string) => feed.match(/<item>[\s\S]*?<\/item>/g) ?? [];

export function postingFromItem(item: string): FoundPosting | null {
  const link = safeLink(field(item, "link") || field(item, "guid"));
  if (!link) return null;
  // "Company: Title"
  const heading = plainText(field(item, "title"));
  const colon = heading.indexOf(": ");
  const [company, title] = colon > 0 ? [heading.slice(0, colon), heading.slice(colon + 2)] : ["", heading];
  const posted = Date.parse(field(item, "pubDate"));
  const description = htmlText(field(item, "description")).slice(0, 100_000);
  return {
    source: "WEWORKREMOTELY",
    externalId: new URL(link).pathname.slice(0, 500),
    title: title.slice(0, 500),
    company: company.slice(0, 300),
    place: plainText(field(item, "region") || "Anywhere").slice(0, 300),
    remote: true,
    salary: "",
    postedAt: Number.isNaN(posted) ? null : new Date(posted).toISOString(),
    url: link.slice(0, 2000),
    via: "",
    description,
    complete: description.length > 0,
  };
}

async function searchPage(query: SearchQuery, _credentials: Record<string, never>, _next: string | null, context: RequestContext = {}): Promise<SearchPage> {
  const headers = { accept: "application/rss+xml, application/xml", "user-agent": BROWSER_USER_AGENT };
  const feeds = await Promise.all(FEEDS.map((path) => requestText("WEWORKREMOTELY", new URL(`${context.baseUrl ?? BASE}${path}`), { headers, signal: context.signal })));
  if (!feeds.some((feed) => feed.includes("<rss"))) throw jobSearchError("changed", "WEWORKREMOTELY", { detail: `${FEEDS[0]}: not RSS` });

  const seen = new Set<string>();
  const postings: FoundPosting[] = [];
  for (const item of feeds.flatMap(itemsOf)) {
    const posting = postingFromItem(item);
    if (!posting || seen.has(posting.externalId)) continue;
    seen.add(posting.externalId);
    if (!matchesKeywords(query.keywords, [posting.title, posting.company, field(item, "category")], posting.description)) continue;
    if (postedInTime(query.postedWithin, posting.postedAt)) postings.push(posting);
  }
  postings.sort((a, b) => (b.postedAt ?? "").localeCompare(a.postedAt ?? ""));
  return { postings, next: null };
}

export const weworkremotely: JobSourceAdapter<"WEWORKREMOTELY"> = {
  source: "WEWORKREMOTELY",
  search: searchPage,
  details: async (posting) => (posting.description ? posting.description : null),
  test: async (credentials, context) => {
    await searchPage({ keywords: "", place: "", country: "", radiusKm: 25, remoteOnly: false, postedWithin: "any" }, credentials, null, context);
  },
};
