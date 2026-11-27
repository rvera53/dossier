import { afterEach, describe, expect, it, vi } from "vitest";

import { stubFetch } from "@/lib/ai/test-http";

import { EMPTY_QUERY } from "@/lib/job-search/search";

import { computrabajoAdapter as computrabajo, descriptionFromPage, postedAt, searchUrl, slug } from "./computrabajo";

// Computrabajo, read from its pages (local change). The cards copy the
// shape of its result page on 27 November 2026.

const query = { ...EMPTY_QUERY, keywords: "Soporte técnico", place: "Querétaro", country: "mx", radiusKm: null, postedWithin: "week" as const };
const none = {};
const html = (body: string) => new Response(body, { status: 200, headers: { "content-type": "text/html" } });
const NOW = Date.parse("2026-11-27T12:00:00Z");

const card = (id: string, { company = "", workplace = "", salary = "$ 35,000.00 (Mensual)", date = "Hace  2  d&#xED;as" } = {}) => `
<article class="box_offer" data-id='${id}' id="${id}" data-offers-grid-offer-item-container>
  <h2 class="fs18 fwB prB">
    <a class="js-o-link fc_base" href="/ofertas-de-trabajo/oferta-de-trabajo-de-gerente-en-el-marques-${id}#lc=ListOffers-Score6-0">
      Gerente de soporte
    </a>
    <div class="tags"><span class="tag hide" viewed-offer-tag>Vista</span></div>
  </h2>
  <p class="dFlex vm_fx fs16 fc_base mt5">${
    company ||
    `<span class="fx_none mr10"><span class="fwB">3.8</span><span class="star"></span></span>
      <a class="fc_base t_ellipsis" href="https://mx.computrabajo.com/empresas/acme" offer-grid-article-company-url>Black Umbrella Solutions</a>`
  }</p>
  <p class="fs16 fc_base mt5"><span class="mr10">El Marqu&#xE9;s, Quer&#xE9;taro</span></p>
  <div class="fs13 mt15">
    ${salary ? `<span class="dIB mr10"><span class="icon i_salary"></span>${salary}</span>` : ""}
    ${workplace ? `<span class="dIB mr10"><span class="icon ${workplace === "Remoto" ? "i_home" : "i_home_office"}"></span>${workplace}</span>` : ""}
  </div>
  <p class="fs13 fc_aux mt15">${date}</p>
</article>`;

const results = (...cards: string[]) => `<html><body><h1>${cards.length} Trabajos</h1><div>${cards.join("")}</div></body></html>`;

afterEach(() => vi.unstubAllGlobals());

describe("Computrabajo addresses", () => {
  it("turns words and places into its slugs", () => {
    expect(slug("Soporte técnico")).toBe("soporte-tecnico");
    expect(slug("  Mac / Jamf admin ")).toBe("mac-jamf-admin");
  });

  it("searches the country's site, with the place, the days and the page", () => {
    expect(searchUrl(query, 1).href).toBe("https://mx.computrabajo.com/trabajo-de-soporte-tecnico-en-queretaro?pubdate=7");
    expect(searchUrl({ ...query, place: "Bogotá, Cundinamarca", country: "co", postedWithin: "any" }, 3).href).toBe(
      "https://co.computrabajo.com/trabajo-de-soporte-tecnico-en-bogota?p=3",
    );
    expect(searchUrl({ ...query, place: "", postedWithin: "3days" }, 1).href).toBe("https://mx.computrabajo.com/trabajo-de-soporte-tecnico?pubdate=3");
  });

  it("asks for remote work as its own place", () => {
    expect(searchUrl({ ...query, remoteOnly: true }, 1).pathname).toBe("/trabajo-de-soporte-tecnico-en-remoto");
  });
});

describe("Computrabajo dates", () => {
  it("reads how long ago it was posted", () => {
    expect(postedAt("Hace  2  días", NOW)).toBe("2026-11-25T12:00:00.000Z");
    expect(postedAt("Hace 18 horas", NOW)).toBe("2026-11-26T18:00:00.000Z");
    expect(postedAt("Hace 12 minutos", NOW)).toBe("2026-11-27T11:48:00.000Z");
    expect(postedAt("Ayer", NOW)).toBe("2026-11-26T12:00:00.000Z");
    expect(postedAt("Hoy", NOW)).toBe("2026-11-27T12:00:00.000Z");
    expect(postedAt("Hace 1 mes", NOW)).toBe("2026-10-28T12:00:00.000Z");
    expect(postedAt("Actualizada", NOW)).toBeNull();
  });
});

describe("Computrabajo search", () => {
  it("reads the cards: company without its rating, place, salary, workplace and link", async () => {
    vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
    const requests = stubFetch(() => html(results(card("AAA"), card("BBB", { company: "Importante empresa del sector", workplace: "Remoto", salary: "" }))));
    const page = await computrabajo.search(query, none, null);
    vi.useRealTimers();

    expect(requests[0].url.href).toBe("https://mx.computrabajo.com/trabajo-de-soporte-tecnico-en-queretaro?pubdate=7");
    expect(page.next).toBeNull();
    expect(page.postings[0]).toEqual({
      source: "COMPUTRABAJO",
      externalId: "AAA",
      title: "Gerente de soporte",
      company: "Black Umbrella Solutions",
      place: "El Marqués, Querétaro",
      remote: null,
      salary: "$ 35,000.00 (Mensual)",
      postedAt: "2026-11-25T12:00:00.000Z",
      url: "https://mx.computrabajo.com/ofertas-de-trabajo/oferta-de-trabajo-de-gerente-en-el-marques-AAA",
      via: "",
      description: "",
      complete: false,
    });
    expect(page.postings[1]).toMatchObject({ company: "Importante empresa del sector", remote: true, salary: "" });
  });

  it("calls a hybrid posting not remote", async () => {
    stubFetch(() => html(results(card("AAA", { workplace: "Presencial y remoto" }))));
    expect((await computrabajo.search(query, none, null)).postings[0].remote).toBe(false);
  });

  it("asks for the next page after a full one, and drops repeats", async () => {
    const ids = Array.from({ length: 20 }, (_, index) => `ID${index % 19}`);
    const requests = stubFetch(() => html(results(...ids.map((id) => card(id)))));
    const page = await computrabajo.search(query, none, "page:2");
    expect(requests[0].url.searchParams.get("p")).toBe("2");
    expect(page.postings).toHaveLength(19);
    expect(page.next).toBe("page:3");
  });

  it("finds nothing on a page without results, and says when the page changed", async () => {
    stubFetch(() => html("<html><body><p>No hay ofertas</p></body></html>"));
    expect(await computrabajo.search(query, none, null)).toEqual({ postings: [], next: null });

    stubFetch(() => html(`<html><body><div data-offers-grid-offer-item-container></div></body></html>`));
    await expect(computrabajo.search(query, none, null)).rejects.toMatchObject({ problem: "changed" });

    stubFetch(() => html(results(`<article class="box_offer" data-id="X"><h2>No link</h2></article>`)));
    await expect(computrabajo.search(query, none, null)).rejects.toMatchObject({ problem: "changed" });
  });

  it("doesn't ask without keywords", async () => {
    const requests = stubFetch(() => html(results(card("AAA"))));
    expect(await computrabajo.search({ ...query, keywords: " ¿? " }, none, null)).toEqual({ postings: [], next: null });
    expect(requests).toHaveLength(0);
  });
});

describe("Computrabajo posting text", () => {
  const ld = (posting: object) =>
    `<script type="application/ld+json">${JSON.stringify({ "@context": "https://schema.org/", "@graph": [{ "@type": "Organization" }, { "@type": "JobPosting", ...posting }] })}</script>`;

  it("comes from the JobPosting data on its page", () => {
    expect(descriptionFromPage(`<html><head>${ld({ description: "Administra <b>Jamf</b><br/><br/>Requisitos:<br/>- Inglés" })}</head></html>`)).toBe(
      "Administra Jamf\nRequisitos:\n- Inglés",
    );
  });

  it("or from the description box when the data is missing", () => {
    expect(descriptionFromPage(`<div div-link="oferta"><h2>Descripción de la oferta</h2><p>Soporte a Macs</p></div>`)).toBe("Descripción de la oferta\nSoporte a Macs");
    expect(descriptionFromPage("<html></html>")).toBeNull();
  });

  it("is fetched from the posting's page", async () => {
    const requests = stubFetch(() => html(ld({ description: "Soporte a Macs" })));
    const text = await computrabajo.details(
      { source: "COMPUTRABAJO", externalId: "AAA", url: "https://mx.computrabajo.com/ofertas-de-trabajo/oferta-AAA" } as never,
      none,
    );
    expect(requests[0].url.href).toBe("https://mx.computrabajo.com/ofertas-de-trabajo/oferta-AAA");
    expect(text).toBe("Soporte a Macs");
  });
});
