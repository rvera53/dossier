import { afterEach, describe, expect, it, vi } from "vitest";

import { json, stubFetch } from "@/lib/ai/test-http";

import { himalayas } from "./himalayas";
import { jobicy } from "./jobicy";
import { linkedin } from "./linkedin";
import { remotive } from "./remotive";
import { EMPTY_QUERY } from "./search";
import { matchesKeywords } from "./text";
import { weworkremotely } from "./weworkremotely";

// The remote job boards and LinkedIn, which need no key.

const query = { ...EMPTY_QUERY, keywords: "jamf admin", country: "mx" };
const none = {} as Record<string, never>;
const html = (body: string) => new Response(body, { status: 200, headers: { "content-type": "text/html" } });

afterEach(() => vi.unstubAllGlobals());

describe("keywords for the boards Dossier filters itself", () => {
  it("wants every word in the heading, in any case and without accents", () => {
    expect(matchesKeywords("mac admin", ["Senior Mac Administrator"])).toBe(true);
    expect(matchesKeywords("queretaro", ["Querétaro, México"])).toBe(true);
    expect(matchesKeywords("jamf admin", ["Jamf engineer"])).toBe(false);
    expect(matchesKeywords("it support", ["IT Support Specialist"])).toBe(true);
    expect(matchesKeywords("it support", ["Help with support tickets"])).toBe(false);
    expect(matchesKeywords("", ["anything"])).toBe(true);
  });

  it("or the words together in the description", () => {
    expect(matchesKeywords("jamf", ["Systems Engineer"], "You'll run Jamf Pro and Okta.")).toBe(true);
    expect(matchesKeywords("it support", ["Systems Engineer"], "Lead IT support for 200 people.")).toBe(true);
    expect(matchesKeywords("it support", ["ML Engineer"], "We support you. It's a great team.")).toBe(false);
  });
});

describe("Himalayas", () => {
  const job = (guid: string, extra: object = {}) => ({
    guid: `https://himalayas.app/companies/acme/jobs/${guid}`,
    title: "Jamf Admin",
    companyName: "Acme",
    description: "<p>Run our <strong>Jamf</strong> fleet.</p><ul><li>Macs</li><li>Scripts</li></ul>",
    applicationLink: `https://himalayas.app/companies/acme/jobs/${guid}?utm_source=api`,
    minSalary: 60000,
    maxSalary: 80000,
    currency: "USD",
    salaryPeriod: "annual",
    locationRestrictions: [],
    pubDate: 1793000000,
    ...extra,
  });

  it("searches by page and keeps the postings open to the country or to anywhere", async () => {
    const requests = stubFetch(() =>
      json({ totalCount: 40, jobs: [job("a"), job("b", { locationRestrictions: ["Mexico", "Canada"] }), job("c", { locationRestrictions: ["United States"] })] }),
    );
    const page = await himalayas.search(query, none, "page:2");
    expect(Object.fromEntries(requests[0].url.searchParams)).toEqual({ q: "jamf admin", page: "2" });
    expect(page.next).toBeNull();
    expect(page.postings.map((posting) => posting.place)).toEqual(["Anywhere", "Mexico, Canada"]);
    expect(page.postings[0]).toMatchObject({
      source: "HIMALAYAS",
      title: "Jamf Admin",
      company: "Acme",
      remote: true,
      salary: "USD 60,000–80,000 a year",
      postedAt: new Date(1793000000 * 1000).toISOString(),
      description: "Run our Jamf fleet.\nMacs\nScripts",
      complete: true,
    });
  });

  it("has no next page after the last one", async () => {
    stubFetch(() => json({ totalCount: 3, jobs: [job("a")] }));
    expect((await himalayas.search(query, none, null)).next).toBeNull();
  });

  it("reads on while pages keep too few, up to five at a time", async () => {
    const requests = stubFetch((request) => json({ totalCount: 500, jobs: [job(`open-${request.url.searchParams.get("page")}`), job("us", { locationRestrictions: ["United States"] })] }));
    const page = await himalayas.search(query, none, null);
    expect(requests.map((request) => request.url.searchParams.get("page"))).toEqual(["1", "2", "3", "4", "5"]);
    expect(page.postings).toHaveLength(5);
    expect(page.next).toBe("page:6");
  });

  it("stops reading once it has enough", async () => {
    const requests = stubFetch((request) => json({ totalCount: 500, jobs: Array.from({ length: 10 }, (_, index) => job(`${request.url.searchParams.get("page")}-${index}`)) }));
    expect((await himalayas.search(query, none, "page:3")).next).toBe("page:4");
    expect(requests).toHaveLength(1);
  });
});

describe("Remotive", () => {
  it("filters its latest postings by the keywords itself, in one page", async () => {
    stubFetch(() =>
      json({
        jobs: [
          { id: 1, title: "Jamf Administrator", company_name: "Acme", url: "https://remotive.com/remote-jobs/it/jamf-1", publication_date: "2026-10-20T10:00:00", candidate_required_location: "Worldwide", salary: "70K", description: "<p>Macs</p>" },
          { id: 2, title: "Copywriter", company_name: "Words", url: "https://remotive.com/remote-jobs/writing/copy-2", description: "<p>Words</p>" },
        ],
      }),
    );
    const page = await remotive.search(query, none, null);
    expect(page.next).toBeNull();
    expect(page.postings).toHaveLength(1);
    expect(page.postings[0]).toMatchObject({ source: "REMOTIVE", externalId: "1", place: "Worldwide", salary: "70K", postedAt: "2026-10-20T10:00:00.000Z", complete: true });
  });
});

describe("Jobicy", () => {
  it("searches by tag and keeps the posting's own page as its link", async () => {
    const requests = stubFetch(() =>
      json({
        jobs: [{ id: 7, url: "https://jobicy.com/jobs/7-it-engineer", jobTitle: "IT Engineer", companyName: "Acme", jobGeo: "LATAM", pubDate: "2026-10-26T04:07:03+00:00", jobDescription: "<p>Jamf admin and Okta</p>", salaryMin: 48000, salaryMax: 67000, salaryCurrency: "GBP", salaryPeriod: "yearly" }],
      }),
    );
    const page = await jobicy.search(query, none, null);
    expect(Object.fromEntries(requests[0].url.searchParams)).toEqual({ count: "100", tag: "jamf admin" });
    expect(page.postings[0]).toMatchObject({ source: "JOBICY", url: "https://jobicy.com/jobs/7-it-engineer", place: "LATAM", salary: "GBP 48,000–67,000 a year", description: "Jamf admin and Okta" });
  });

  it("leaves out what its loose tag lets through", async () => {
    stubFetch(() => json({ jobs: [{ id: 8, url: "https://jobicy.com/jobs/8-ml", jobTitle: "ML Engineer", jobDescription: "<p>Models</p>" }] }));
    expect((await jobicy.search(query, none, null)).postings).toEqual([]);
  });

  it("reads no jobs at all as an empty page", async () => {
    stubFetch(() => json({ success: true, jobCount: 0 }));
    expect((await jobicy.search(query, none, null)).postings).toEqual([]);
  });
});

describe("We Work Remotely", () => {
  const item = (slug: string, title: string, description: string) => `
    <item>
      <title>${title}</title>
      <region>Anywhere in the World</region>
      <category>DevOps and Sysadmin</category>
      <description>${description}</description>
      <pubDate>Tue, 27 Oct 2026 07:30:51 +0000</pubDate>
      <guid>https://weworkremotely.com/remote-jobs/${slug}</guid>
      <link>https://weworkremotely.com/remote-jobs/${slug}</link>
    </item>`;
  const feed = (...items: string[]) => html(`<?xml version="1.0"?><rss version="2.0"><channel>${items.join("")}</channel></rss>`);

  it("reads both feeds once each, splits company from title and filters by the keywords", async () => {
    const requests = stubFetch(() =>
      feed(item("acme-jamf-admin", "Acme: Jamf Admin", "&lt;p&gt;Run &lt;strong&gt;Macs&lt;/strong&gt;&lt;/p&gt;"), item("acme-writer", "Acme: Writer", "&lt;p&gt;Words&lt;/p&gt;")),
    );
    const page = await weworkremotely.search(query, none, null);
    expect(requests.map((request) => request.url.pathname)).toEqual(["/remote-jobs.rss", "/categories/remote-devops-sysadmin-jobs.rss"]);
    expect(page.postings).toEqual([
      {
        source: "WEWORKREMOTELY",
        externalId: "/remote-jobs/acme-jamf-admin",
        title: "Jamf Admin",
        company: "Acme",
        place: "Anywhere in the World",
        remote: true,
        salary: "",
        postedAt: "2026-10-27T07:30:51.000Z",
        url: "https://weworkremotely.com/remote-jobs/acme-jamf-admin",
        via: "",
        description: "Run Macs",
        complete: true,
      },
    ]);
  });

  it("says the source changed when the feeds aren't RSS", async () => {
    stubFetch(() => html("<html>Moved</html>"));
    await expect(weworkremotely.search(query, none, null)).rejects.toMatchObject({ problem: "changed" });
  });
});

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
    await linkedin.search({ ...query, place: "Querétaro", radiusKm: 50, remoteOnly: true, postedWithin: "week" }, none, "start:10");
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
    const page = await linkedin.search(query, none, null);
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
    expect(await linkedin.search(query, none, null)).toEqual({ postings: [], next: null });
    stubFetch(() => html("<ul><li>Sign in to see more</li></ul>"));
    await expect(linkedin.search(query, none, null)).rejects.toMatchObject({ problem: "changed" });
  });

  const posting = (text: string) => html(`<div class="description__text"><div class="show-more-less-html__markup"><p>${text}</p></div></div>`);
  const fullPage = (title: string) => html(Array.from({ length: 10 }, (_, index) => card(String(index + 1), title)).join(""));

  it("drops a page LinkedIn filled with postings that never mention the keywords", async () => {
    const requests = stubFetch((request) => (request.url.pathname.includes("/jobPosting/") ? posting("Salesforce Developer, Apex and Lightning.") : fullPage("Salesforce Developer")));
    expect(await linkedin.search(query, none, null)).toEqual({ postings: [], next: null });
    expect(requests.map((request) => request.url.pathname.split("/").pop())).toEqual(["search", "1", "2"]);
  });

  it("keeps a page whose postings have the keywords only in their text, with the texts it read", async () => {
    stubFetch((request) => (request.url.pathname.includes("/jobPosting/") ? posting("Own Jamf Pro and help admins.") : fullPage("Senior Systems Engineer")));
    const page = await linkedin.search(query, none, null);
    expect(page.postings).toHaveLength(10);
    expect(page.next).toBe("start:10");
    expect(page.postings[0]).toMatchObject({ description: "Own Jamf Pro and help admins.", complete: true });
    expect(page.postings[2]).toMatchObject({ description: "", complete: false });
  });

  it("keeps the page when LinkedIn turns the check away or answers it with a bot check", async () => {
    stubFetch((request) => (request.url.pathname.includes("/jobPosting/") ? new Response("", { status: 429 }) : fullPage("Senior Systems Engineer")));
    expect((await linkedin.search(query, none, null)).postings).toHaveLength(10);
    stubFetch((request) => (request.url.pathname.includes("/jobPosting/") ? html('<html><head><meta http-equiv="refresh" content="1;url=https://www.linkedin.com" /></head></html>') : fullPage("Senior Systems Engineer")));
    expect((await linkedin.search(query, none, null)).postings).toHaveLength(10);
  });

  it("fetches the whole text from the posting's guest page", async () => {
    stubFetch(() => html(card("42", "Jamf Admin")));
    const [posting] = (await linkedin.search(query, none, null)).postings;
    const requests = stubFetch(() => html('<div class="description__text"><div class="show-more-less-html__markup"><p>Run Macs.</p><ul><li>Jamf</li></ul></div></div>'));
    expect(await linkedin.details(posting, none)).toBe("Run Macs.\nJamf");
    expect(requests[0].url.pathname).toBe("/jobs-guest/jobs/api/jobPosting/42");
  });
});
