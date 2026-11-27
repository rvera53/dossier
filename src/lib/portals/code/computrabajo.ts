import "server-only";

import { parse, type HTMLElement } from "node-html-parser";

import { jobSearchError } from "@/lib/job-search/errors";
import type { FoundPosting, SearchPage, SearchQuery } from "@/lib/job-search/search";

import type { PortalAdapter } from "../engine";
import { BROWSER_USER_AGENT, htmlText, lineText as plainText, requestPage } from "./request";

type RequestContext = { baseUrl?: string; signal?: AbortSignal };

// Computrabajo, the biggest job board in Mexico and much of Latin America
// (local change, ported from the job source of 1.13 and read in code, since
// its result pages have no schema.org data for a config to read). It has no API: Dossier reads the result pages it shows
// visitors, free and without a key, and the posting's whole text from the
// JobPosting data on its page. Checked on 27 November 2026; Computrabajo can
// change these pages at any time. Indeed and OCC were left out: both answer
// automated requests with Cloudflare's bot check.

export const COMPUTRABAJO = "COMPUTRABAJO";

const PAGE_SIZE = 20;
const HEADERS = { "user-agent": BROWSER_USER_AGENT, "accept-language": "es-MX,es;q=0.9", accept: "text/html" };

const siteFor = (country: string, baseUrl?: string) => baseUrl ?? `https://${country || "mx"}.computrabajo.com`;

/** A part of its addresses: "Querétaro" is "queretaro", "mac admin" is "mac-admin". */
export function slug(value: string): string {
  return value
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/** Its days for each "posted within"; it only offers some, so "3days" asks for 3 and "month" for 30. */
const PUBDATE: Partial<Record<SearchQuery["postedWithin"], number>> = { day: 1, "3days": 3, week: 7, month: 30 };

export function searchUrl(query: SearchQuery, page: number, baseUrl?: string): URL {
  const keywords = slug(query.keywords);
  // Remote work is a place of its own; a city with it would narrow to the remote postings of employers there.
  const place = query.remoteOnly ? "remoto" : slug(query.place.split(",")[0] ?? "");
  const url = new URL(`${siteFor(query.country, baseUrl)}/trabajo-de-${keywords}${place ? `-en-${place}` : ""}`);
  const days = PUBDATE[query.postedWithin];
  if (days) url.searchParams.set("pubdate", String(days));
  if (page > 1) url.searchParams.set("p", String(page));
  return url;
}

const UNITS: Record<string, number> = { minuto: 60_000, hora: 3_600_000, dia: 86_400_000, semana: 7 * 86_400_000, mes: 30 * 86_400_000 };

/** "Hace 2 días", "Ayer", "Hoy", "Hace 18 minutos" as a date; null when it says something else. */
export function postedAt(value: string, now = Date.now()): string | null {
  const text = slug(value);
  if (text === "hoy") return new Date(now).toISOString();
  if (text === "ayer") return new Date(now - UNITS.dia).toISOString();
  const match = /^hace-(\d+)-(minuto|hora|dia|semana|mes)/.exec(text);
  if (!match) return null;
  return new Date(now - Number(match[1]) * UNITS[match[2]]).toISOString();
}

const POSTING_PATH = /^\/ofertas-de-trabajo\/[^#?]+/;

export function postingFromCard(card: HTMLElement, site: string, now = Date.now()): FoundPosting | null {
  const id = card.getAttribute("data-id")?.trim();
  const link = card.querySelector("h2 a");
  const title = plainText(link?.text);
  const path = POSTING_PATH.exec(link?.getAttribute("href") ?? "")?.[0];
  if (!id || !title || !path) return null;

  // The company is a link, or plain text for an unnamed one ("Importante empresa del sector"), after its rating.
  const companyLine = card.querySelector("p.dFlex");
  companyLine?.querySelectorAll(".fx_none").forEach((rating) => rating.remove());
  const company = plainText((card.querySelector("[offer-grid-article-company-url]") ?? companyLine)?.text);
  const place = plainText(card.querySelectorAll("p.fs16").find((line) => line !== companyLine)?.querySelector("span")?.text);
  const salary = plainText(card.querySelector(".i_salary")?.parentNode?.text);
  // "Remoto" alone is remote; "Presencial y remoto" is hybrid, which isn't.
  const workplace = plainText((card.querySelector(".i_home") ?? card.querySelector(".i_home_office"))?.parentNode?.text);
  const date = plainText(card.querySelector("p.fc_aux")?.text);

  return {
    source: COMPUTRABAJO,
    externalId: id,
    title: title.slice(0, 500),
    company: company.slice(0, 300),
    place: place.slice(0, 300),
    remote: workplace === "Remoto" ? true : workplace ? false : null,
    salary: salary.slice(0, 200),
    postedAt: postedAt(date, now),
    url: `${site}${path}`,
    via: "",
    description: "",
    complete: false,
  };
}

async function searchPage(query: SearchQuery, _credentials: Record<string, never>, next: string | null, context: RequestContext = {}): Promise<SearchPage> {
  if (!slug(query.keywords)) return { postings: [], next: null };
  const page = next?.startsWith("page:") ? Math.max(1, Number(next.slice("page:".length)) || 1) : 1;
  const url = searchUrl(query, page, context.baseUrl);
  const html = parse(await requestPage(COMPUTRABAJO, url, { headers: HEADERS, signal: context.signal }));
  const cards = html.querySelectorAll("article.box_offer");
  // A page with no results has no cards and no list; one with a list but no cards is a page Dossier doesn't know.
  if (cards.length === 0 && html.querySelector("[data-offers-grid-offer-item-container]")) {
    throw jobSearchError("changed", COMPUTRABAJO, { detail: `${url.pathname}: no job cards` });
  }

  const site = siteFor(query.country, context.baseUrl);
  const seen = new Set<string>();
  const postings: FoundPosting[] = [];
  for (const card of cards) {
    const posting = postingFromCard(card, site);
    if (!posting || seen.has(posting.externalId)) continue;
    seen.add(posting.externalId);
    postings.push(posting);
  }
  if (cards.length > 0 && postings.length === 0) throw jobSearchError("changed", COMPUTRABAJO, { detail: `${url.pathname}: unreadable job cards` });
  return { postings, next: cards.length >= PAGE_SIZE ? `page:${page + 1}` : null };
}

type JsonLd = { "@type"?: string; "@graph"?: JsonLd[]; description?: string };

/** The posting's whole text, from the JobPosting data on its page. */
export function descriptionFromPage(page: string): string | null {
  const root = parse(page);
  for (const script of root.querySelectorAll('script[type="application/ld+json"]')) {
    let data: JsonLd;
    try {
      data = JSON.parse(script.text) as JsonLd;
    } catch {
      continue;
    }
    const posting = [data, ...(data["@graph"] ?? [])].find((item) => item["@type"] === "JobPosting");
    const text = htmlText(posting?.description).slice(0, 100_000);
    if (text) return text;
  }
  // Its page without the data: the box that holds the description.
  const box = root.querySelector('[div-link="oferta"]');
  return htmlText(box?.innerHTML).slice(0, 100_000) || null;
}

async function postingText(posting: FoundPosting, context: RequestContext): Promise<string | null> {
  const address = new URL(posting.url);
  const url = context.baseUrl ? new URL(`${context.baseUrl}${address.pathname}`) : address;
  return descriptionFromPage(await requestPage(COMPUTRABAJO, url, { headers: HEADERS, signal: context.signal }));
}

export const computrabajoAdapter: PortalAdapter = {
  id: COMPUTRABAJO,
  search: (query, _fields, next, context) => searchPage(query, {}, next, context),
  details: (posting, _fields, context) => postingText(posting, context ?? {}),
  test: async (_fields, context) => {
    await searchPage({ keywords: "soporte tecnico", place: "", country: "mx", radiusKm: null, remoteOnly: false, postedWithin: "week" }, {}, null, context);
  },
};
