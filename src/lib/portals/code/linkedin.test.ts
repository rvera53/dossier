import { afterEach, describe, expect, it, vi } from "vitest";

import { stubFetch } from "@/lib/ai/test-http";
import { EMPTY_QUERY } from "@/lib/job-search/search";

import { linkedinAdapter } from "./linkedin";

// LinkedIn's guest search, read in code (local change, ported from 1.13).

const query = { ...EMPTY_QUERY, keywords: "jamf admin", country: "mx", radiusKm: null };
const none = {};
const html = (body: string) => new Response(body, { status: 200, headers: { "content-type": "text/html" } });

afterEach(() => vi.unstubAllGlobals());

describe("LinkedIn", () => {
  const card = (id: string, title: string) => `
    <li><div class="base-card" data-entity-urn="urn:li:jobPosting:${id}">
      <h3 class="base-search-card__title"> ${title} </h3>
      <h4 class="base-search-card__subtitle"><a>Acme</a></h4>
      <span class="job-search-card__location">Querétaro, Mexico</span>
      <time class="job-search-card__listdate" datetime="2026-10-12">2 weeks ago</time>
    </div></li>`;

  it("asks its guest search with the place and country, remote and date filters", async () => {
    const requests = stubFetch(() => html(card("1", "Jamf Admin")));
    await linkedinAdapter.search({ ...query, place: "Querétaro", radiusKm: 50, remoteOnly: true, postedWithin: "week" }, none, "start:10");
    expect(Object.fromEntries(requests[0].url.searchParams)).toEqual({
      keywords: "jamf admin",
      location: "Querétaro, Mexico",
      distance: "31",
      f_WT: "2",
      f_TPR: "r604800",
      start: "10",
    });
  });

  it("reads the cards, incomplete, and pages on while pages are full", async () => {
    stubFetch(() => html(Array.from({ length: 10 }, (_, index) => card(String(index + 1), `Jamf Admin ${index + 1}`)).join("")));
    const page = await linkedinAdapter.search(query, none, null);
    expect(page.next).toBe("start:10");
    expect(page.postings[0]).toEqual({
      source: "LINKEDIN",
      externalId: "1",
      title: "Jamf Admin 1",
      company: "Acme",
      place: "Querétaro, Mexico",
      remote: null,
      salary: "",
      postedAt: "2026-10-12T00:00:00.000Z",
      url: "https://www.linkedin.com/jobs/view/1/",
      via: "",
      description: "",
      complete: false,
    });
  });

  it("ends on an empty page, and says the source changed when a page has no cards it knows", async () => {
    stubFetch(() => html(""));
    expect(await linkedinAdapter.search(query, none, null)).toEqual({ postings: [], next: null });
    stubFetch(() => html("<ul><li>Sign in to see more</li></ul>"));
    await expect(linkedinAdapter.search(query, none, null)).rejects.toMatchObject({ problem: "changed" });
  });

  const posting = (text: string) => html(`<div class="description__text"><div class="show-more-less-html__markup"><p>${text}</p></div></div>`);
  const fullPage = (title: string) => html(Array.from({ length: 10 }, (_, index) => card(String(index + 1), title)).join(""));

  it("drops a page LinkedIn filled with postings that never mention the keywords", async () => {
    const requests = stubFetch((request) => (request.url.pathname.includes("/jobPosting/") ? posting("Salesforce Developer, Apex and Lightning.") : fullPage("Salesforce Developer")));
    expect(await linkedinAdapter.search(query, none, null)).toEqual({ postings: [], next: null });
    expect(requests.map((request) => request.url.pathname.split("/").pop())).toEqual(["search", "1", "2"]);
  });

  it("keeps a page whose postings have the keywords only in their text, with the texts it read", async () => {
    stubFetch((request) => (request.url.pathname.includes("/jobPosting/") ? posting("Own Jamf Pro and help admins.") : fullPage("Senior Systems Engineer")));
    const page = await linkedinAdapter.search(query, none, null);
    expect(page.postings).toHaveLength(10);
    expect(page.next).toBe("start:10");
    expect(page.postings[0]).toMatchObject({ description: "Own Jamf Pro and help admins.", complete: true });
    expect(page.postings[2]).toMatchObject({ description: "", complete: false });
  });

  it("keeps the page when LinkedIn turns the check away or answers it with a bot check", async () => {
    stubFetch((request) => (request.url.pathname.includes("/jobPosting/") ? new Response("", { status: 429 }) : fullPage("Senior Systems Engineer")));
    expect((await linkedinAdapter.search(query, none, null)).postings).toHaveLength(10);
    stubFetch((request) => (request.url.pathname.includes("/jobPosting/") ? html('<html><head><meta http-equiv="refresh" content="1;url=https://www.linkedin.com" /></head></html>') : fullPage("Senior Systems Engineer")));
    expect((await linkedinAdapter.search(query, none, null)).postings).toHaveLength(10);
  });

  it("fetches the whole text from the posting's guest page", async () => {
    stubFetch(() => html(card("42", "Jamf Admin")));
    const [posting] = (await linkedinAdapter.search(query, none, null)).postings;
    const requests = stubFetch(() => html('<div class="description__text"><div class="show-more-less-html__markup"><p>Run Macs.</p><ul><li>Jamf</li></ul></div></div>'));
    expect(await linkedinAdapter.details(posting, none)).toBe("Run Macs.\nJamf");
    expect(requests[0].url.pathname).toBe("/jobs-guest/jobs/api/jobPosting/42");
  });
});
