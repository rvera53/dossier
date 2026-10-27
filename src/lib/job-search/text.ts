import "server-only";

import { parse } from "node-html-parser";

/** Text from a source's field that may hold HTML ("<strong>Developer</strong> &amp; more"), on one line. */
export function plainText(value: string | null | undefined): string {
  if (!value) return "";
  return parse(value).text.replace(/\s+/g, " ").trim();
}

/** A description in HTML as plain text, one paragraph or list item per line. */
export function htmlText(value: string | null | undefined): string {
  if (!value) return "";
  return parse(value)
    .structuredText.replace(/[ \t ]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Lower case without accents, so "Querétaro" finds "queretaro". */
const folded = (value: string) => value.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();

const escaped = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Whether `words` start a word in `text`, one after the other when `together`. */
function startsWords(words: string[], text: string, together = false): boolean {
  const start = "(?:^|[^\\p{L}\\p{N}])";
  if (together) return new RegExp(`${start}${words.map(escaped).join("[^\\p{L}\\p{N}]+")}`, "u").test(text);
  return words.every((word) => new RegExp(`${start}${escaped(word)}`, "u").test(text));
}

/**
 * Whether a posting fits the keywords, for the sources that only hand over
 * a feed and leave the searching to Dossier: every word starts a word in its
 * heading (title, company, category), so "mac admin" finds "Mac
 * Administrator" and "it" doesn't find "with"; or the words come together in
 * its description, so "jamf" finds a sysadmin posting that asks for Jamf.
 */
export function matchesKeywords(keywords: string, heading: string[], description = ""): boolean {
  const words = folded(keywords).split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  return startsWords(words, folded(heading.join(" "))) || startsWords(words, folded(description), true);
}

/** A description in light Markdown ("**Bold**", "- items") as plain text, line breaks kept. */
export function fromMarkdown(value: string | null | undefined): string {
  if (!value) return "";
  return value
    .replace(/\r\n?/g, "\n")
    .replace(/\*\*(.+?)\*\*/g, "$1")
    .replace(/__(.+?)__/g, "$1")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
