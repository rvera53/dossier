import "server-only";

import { z } from "zod";

import type { JobSourceAdapter, RequestContext } from "./adapter";
import { jobSearchError } from "./errors";
import { requestJson } from "./http";
import { postedInTime, safeLink, type FoundPosting, type SearchPage, type SearchQuery } from "./search";
import { htmlText, matchesKeywords, plainText } from "./text";

// Remotive: remote jobs, free and without a key, with the whole posting. Its
// free feed only holds its latest postings and pays no attention to the
// search (checked 27 October 2026), so Dossier filters them itself, all in
// one page. Its terms ask to mention Remotive and link back to it.

const BASE = "https://remotive.com/api";

const maybeText = z.string().nullish().catch(null);

const jobSchema = z.object({
  id: z.union([z.string(), z.number()]).transform(String),
  url: maybeText,
  title: maybeText,
  company_name: maybeText,
  category: maybeText,
  tags: z.array(z.string()).nullish().catch(null),
  publication_date: maybeText,
  candidate_required_location: maybeText,
  salary: maybeText,
  description: maybeText,
});
type Job = z.output<typeof jobSchema>;

const responseSchema = z.object({ jobs: z.array(z.unknown()) });

/** Its dates have no time zone; they're UTC. */
function postedAtOf(value: string | null | undefined): string | null {
  if (!value) return null;
  const time = Date.parse(/[zZ]|[+-]\d\d:?\d\d$/.test(value) ? value : `${value}Z`);
  return Number.isNaN(time) ? null : new Date(time).toISOString();
}

export function postingFromJob(job: Job): FoundPosting {
  const description = htmlText(job.description).slice(0, 100_000);
  return {
    source: "REMOTIVE",
    externalId: job.id.slice(0, 500),
    title: plainText(job.title).slice(0, 500),
    company: plainText(job.company_name).slice(0, 300),
    place: plainText(job.candidate_required_location || "Anywhere").slice(0, 300),
    remote: true,
    salary: plainText(job.salary).slice(0, 200),
    postedAt: postedAtOf(job.publication_date),
    url: safeLink(job.url).slice(0, 2000),
    via: "",
    description,
    complete: description.length > 0,
  };
}

async function searchPage(query: SearchQuery, _credentials: Record<string, never>, _next: string | null, context: RequestContext = {}): Promise<SearchPage> {
  const url = new URL(`${context.baseUrl ?? BASE}/remote-jobs`);
  url.searchParams.set("search", query.keywords);
  const answer = responseSchema.safeParse(await requestJson("REMOTIVE", url, { signal: context.signal }));
  if (!answer.success) throw jobSearchError("changed", "REMOTIVE", { detail: `${url.pathname}: unexpected answer` });

  const seen = new Set<string>();
  const postings: FoundPosting[] = [];
  for (const item of answer.data.jobs) {
    const job = jobSchema.safeParse(item);
    if (!job.success || seen.has(job.data.id)) continue;
    seen.add(job.data.id);
    const posting = postingFromJob(job.data);
    if (!matchesKeywords(query.keywords, [posting.title, posting.company, job.data.category ?? "", ...(job.data.tags ?? [])], posting.description)) continue;
    if (postedInTime(query.postedWithin, posting.postedAt)) postings.push(posting);
  }
  return { postings, next: null };
}

export const remotive: JobSourceAdapter<"REMOTIVE"> = {
  source: "REMOTIVE",
  search: searchPage,
  details: async (posting) => (posting.description ? posting.description : null),
  test: async (credentials, context) => {
    await searchPage({ keywords: "", place: "", country: "", radiusKm: 25, remoteOnly: false, postedWithin: "any" }, credentials, null, context);
  },
};
