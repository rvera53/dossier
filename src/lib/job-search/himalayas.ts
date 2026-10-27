import "server-only";

import { z } from "zod";

import type { JobSourceAdapter, RequestContext } from "./adapter";
import { countryName } from "./countries";
import { jobSearchError } from "./errors";
import { requestJson } from "./http";
import { postedInTime, safeLink, type FoundPosting, type SearchPage, type SearchQuery } from "./search";
import { htmlText, plainText } from "./text";

// Himalayas: remote jobs, free and without a key. Its search pages by number,
// 20 to a page, and carries the whole posting. Its country filter answers
// nothing (checked 27 October 2026), so Dossier keeps the postings open to the
// chosen country, or to anywhere, from each one's own list.

const BASE = "https://himalayas.app/jobs/api";
const PAGE_SIZE = 20;

const maybeText = z.string().nullish().catch(null);
const maybeNumber = z.coerce.number().nullish().catch(null);

const jobSchema = z.object({
  guid: z.string().min(1),
  title: maybeText,
  companyName: maybeText,
  description: maybeText,
  excerpt: maybeText,
  applicationLink: maybeText,
  minSalary: maybeNumber,
  maxSalary: maybeNumber,
  currency: maybeText,
  salaryPeriod: maybeText,
  locationRestrictions: z.array(z.string()).nullish().catch(null),
  /** Seconds since 1970. */
  pubDate: maybeNumber,
});
type Job = z.output<typeof jobSchema>;

const responseSchema = z.object({ jobs: z.array(z.unknown()), totalCount: z.coerce.number().nullish().catch(null) });

const PERIODS: Record<string, string> = { annual: "a year", yearly: "a year", monthly: "a month", hourly: "an hour" };

function salaryOf(job: Job): string {
  const { minSalary: min, maxSalary: max } = job;
  if (!min && !max) return "";
  const amount = (value: number) => Math.round(value).toLocaleString("en-US");
  const range = min && max && min !== max ? `${amount(min)}–${amount(max)}` : amount((min || max)!);
  return [job.currency, range, PERIODS[job.salaryPeriod ?? ""] ?? ""].filter(Boolean).join(" ");
}

/** Open to the country, or to anywhere when it names none. */
const openTo = (job: Job, country: string) => !job.locationRestrictions?.length || job.locationRestrictions.includes(countryName(country));

export function postingFromJob(job: Job): FoundPosting {
  const description = htmlText(job.description).slice(0, 100_000);
  return {
    source: "HIMALAYAS",
    externalId: job.guid.slice(0, 500),
    title: plainText(job.title).slice(0, 500),
    company: plainText(job.companyName).slice(0, 300),
    place: (job.locationRestrictions?.length ? job.locationRestrictions.join(", ") : "Anywhere").slice(0, 300),
    remote: true,
    salary: salaryOf(job).slice(0, 200),
    postedAt: job.pubDate ? new Date(job.pubDate * 1000).toISOString() : null,
    url: safeLink(job.applicationLink ?? job.guid).slice(0, 2000),
    via: "",
    description: description || plainText(job.excerpt),
    complete: description.length > 0,
  };
}

/** One of its pages: the postings that fit the search, and whether there's a page after it. */
async function onePage(query: SearchQuery, page: number, context: RequestContext): Promise<{ postings: FoundPosting[]; more: boolean }> {
  const url = new URL(`${context.baseUrl ?? BASE}/search`);
  url.searchParams.set("q", query.keywords);
  url.searchParams.set("page", String(page));
  const answer = responseSchema.safeParse(await requestJson("HIMALAYAS", url, { signal: context.signal }));
  if (!answer.success) throw jobSearchError("changed", "HIMALAYAS", { detail: `${url.pathname}: unexpected answer` });

  const postings: FoundPosting[] = [];
  for (const item of answer.data.jobs) {
    const job = jobSchema.safeParse(item);
    if (!job.success) continue;
    if (query.country && !openTo(job.data, query.country)) continue;
    const posting = postingFromJob(job.data);
    if (postedInTime(query.postedWithin, posting.postedAt)) postings.push(posting);
  }
  return { postings, more: page * PAGE_SIZE < (answer.data.totalCount ?? 0) && answer.data.jobs.length > 0 };
}

/**
 * Most of its postings are open to a few countries only, so a page can keep
 * none of them: it reads on, up to MAX_PAGES at a time, until it has some.
 */
const MAX_PAGES = 5;
const ENOUGH = 10;

async function searchPage(query: SearchQuery, _credentials: Record<string, never>, next: string | null, context: RequestContext = {}): Promise<SearchPage> {
  const first = next?.startsWith("page:") ? Math.max(1, Number(next.slice("page:".length)) || 1) : 1;
  const seen = new Set<string>();
  const postings: FoundPosting[] = [];
  let page = first;
  for (; page < first + MAX_PAGES; page++) {
    const answer = await onePage(query, page, context);
    for (const posting of answer.postings) {
      if (seen.has(posting.externalId)) continue;
      seen.add(posting.externalId);
      postings.push(posting);
    }
    if (!answer.more) return { postings, next: null };
    if (postings.length >= ENOUGH) return { postings, next: `page:${page + 1}` };
  }
  return { postings, next: `page:${page}` };
}

export const himalayas: JobSourceAdapter<"HIMALAYAS"> = {
  source: "HIMALAYAS",
  search: searchPage,
  // Search results carry the whole description.
  details: async (posting) => (posting.description ? posting.description : null),
  test: async (credentials, context) => {
    await searchPage({ keywords: "developer", place: "", country: "", radiusKm: 25, remoteOnly: false, postedWithin: "any" }, credentials, null, context);
  },
};
