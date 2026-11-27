import "server-only";

import { parse } from "node-html-parser";

import { jobSearchError } from "@/lib/job-search/errors";
import { readLimited } from "@/lib/job-search/http";

// What the portals read from their pages in code need (local change): a
// browser's request with a time and size limit, and text from HTML. Each
// portal has a fixed host, so there's no address to guard.

export const BROWSER_USER_AGENT = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

const TIMEOUT_MS = 30_000;
const MAX_BYTES = 5 * 1024 * 1024;

/** GETs a page as text, turning every failure into a JobSearchError. */
export async function requestPage(source: string, url: URL, { headers = {}, signal }: { headers?: Record<string, string>; signal?: AbortSignal } = {}): Promise<string> {
  const timeout = AbortSignal.timeout(TIMEOUT_MS);
  let response: Response;
  try {
    response = await fetch(url, { headers, signal: signal ? AbortSignal.any([signal, timeout]) : timeout, cache: "no-store" });
  } catch (error) {
    const reason = timeout.aborted ? "timed out" : ((error as { cause?: { code?: string } }).cause?.code ?? "request failed");
    throw jobSearchError("unavailable", source, { detail: `${url.pathname}: ${reason}` });
  }
  const detail = `${url.pathname}: HTTP ${response.status}`;
  if (response.status === 401 || response.status === 403) throw jobSearchError("key", source, { detail });
  if (response.status === 429) throw jobSearchError("quota", source, { detail });
  if (!response.ok) throw jobSearchError(response.status >= 500 ? "unavailable" : "changed", source, { detail });
  const text = await readLimited(response, MAX_BYTES);
  if (text === null) throw jobSearchError("changed", source, { detail: `${url.pathname}: answer over ${MAX_BYTES} bytes` });
  return text;
}

/** Text that may hold HTML, on one line. */
export function lineText(value: string | null | undefined): string {
  if (!value) return "";
  return parse(value).text.replace(/\s+/g, " ").trim();
}

/** A description in HTML as plain text, one paragraph or list item per line. */
export function htmlText(value: string | null | undefined): string {
  if (!value) return "";
  return parse(value)
    .structuredText.replace(/[ \t ]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

const folded = (value: string) => value.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();
const escaped = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Whether every word of `keywords` starts a word somewhere in `texts`, in any case and without accents. */
export function hasKeywords(keywords: string, texts: string[]): boolean {
  const words = folded(keywords).split(/\s+/).filter(Boolean);
  const text = folded(texts.join(" "));
  return words.every((word) => new RegExp(`(?:^|[^\\p{L}\\p{N}])${escaped(word)}`, "u").test(text));
}
