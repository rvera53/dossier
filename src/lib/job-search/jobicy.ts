import "server-only";

import { z } from "zod";

import type { JobSourceAdapter, RequestContext } from "./adapter";
import { jobSearchError } from "./errors";
import { requestJson } from "./http";
import { postedInTime, safeLink, type FoundPosting, type SearchPage, type SearchQuery } from "./search";
import { htmlText, matchesKeywords, plainText } from "./text";

// Jobicy: remote jobs, free and without a key, with the whole posting. Its
// `tag` narrows the search, loosely for more than one word, so Dossier
// checks the keywords itself; up to 100 come back in one page. Its
// terms ask for a credit with a link, and for applying on the posting's own
// page, which is the link Dossier keeps.

const BASE = "https://jobicy.com/api/v2";
const COUNT = 100;

const maybeText = z.string().nullish().catch(null);
const maybeNumber = z.coerce.number().nullish().catch(null);

const jobSchema = z.object({
  id: z.union([z.string(), z.number()]).transform(String),
  url: maybeText,
  jobTitle: maybeText,
  companyName: maybeText,
  jobGeo: maybeText,
  pubDate: maybeText,
  jobExcerpt: maybeText,
  jobDescription: maybeText,
  salaryMin: maybeNumber,
  salaryMax: maybeNumber,
  salaryCurrency: maybeText,
  salaryPeriod: maybeText,
});
type Job = z.output<typeof jobSchema>;

const responseSchema = z.object({ jobs: z.array(z.unknown()).nullish().catch(null) });

const PERIODS: Record<string, string> = { yearly: "a year", monthly: "a month", weekly: "a week", hourly: "an hour" };

function salaryOf(job: Job): string {
  const { salaryMin: min, salaryMax: max } = job;
  if (!min && !max) return "";
  const amount = (value: number) => Math.round(value).toLocaleString("en-US");
  const range = min && max && min !== max ? `${amount(min)}–${amount(max)}` : amount((min || max)!);
  return [job.salaryCurrency, range, PERIODS[job.salaryPeriod ?? ""] ?? ""].filter(Boolean).join(" ");
}

export function postingFromJob(job: Job): FoundPosting {
  const posted = job.pubDate ? Date.parse(job.pubDate) : NaN;
  const description = htmlText(job.jobDescription).slice(0, 100_000);
  return {
    source: "JOBICY",
    externalId: job.id.slice(0, 500),
    title: plainText(job.jobTitle).slice(0, 500),
    company: plainText(job.companyName).slice(0, 300),
    place: plainText(job.jobGeo || "Anywhere").slice(0, 300),
    remote: true,
    salary: salaryOf(job).slice(0, 200),
    postedAt: Number.isNaN(posted) ? null : new Date(posted).toISOString(),
    url: safeLink(job.url).slice(0, 2000),
    via: "",
    description: description || plainText(job.jobExcerpt),
    complete: description.length > 0,
  };
}

async function searchPage(query: SearchQuery, _credentials: Record<string, never>, _next: string | null, context: RequestContext = {}): Promise<SearchPage> {
  const url = new URL(`${context.baseUrl ?? BASE}/remote-jobs`);
  url.searchParams.set("count", String(COUNT));
  if (query.keywords) url.searchParams.set("tag", query.keywords);
  const answer = responseSchema.safeParse(await requestJson("JOBICY", url, { signal: context.signal }));
  if (!answer.success) throw jobSearchError("changed", "JOBICY", { detail: `${url.pathname}: unexpected answer` });

  const seen = new Set<string>();
  const postings: FoundPosting[] = [];
  // No jobs at all comes back as a missing list.
  for (const item of answer.data.jobs ?? []) {
    const job = jobSchema.safeParse(item);
    if (!job.success || seen.has(job.data.id)) continue;
    seen.add(job.data.id);
    const posting = postingFromJob(job.data);
    if (!matchesKeywords(query.keywords, [posting.title, posting.company], posting.description)) continue;
    if (postedInTime(query.postedWithin, posting.postedAt)) postings.push(posting);
  }
  return { postings, next: null };
}

export const jobicy: JobSourceAdapter<"JOBICY"> = {
  source: "JOBICY",
  search: searchPage,
  details: async (posting) => (posting.description ? posting.description : null),
  test: async (credentials, context) => {
    await searchPage({ keywords: "developer", place: "", country: "", radiusKm: 25, remoteOnly: false, postedWithin: "any" }, credentials, null, context);
  },
};
