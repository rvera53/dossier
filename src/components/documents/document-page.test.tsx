import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { BUILT_IN_THEMES, resolveTheme } from "@/lib/themes";

import { ContactLine, contactLink, DocumentPage } from "./document-page";

describe("contact details as links", () => {
  it("links web addresses, with or without the scheme", () => {
    expect(contactLink("raulvera.it.com")).toEqual({ href: "https://raulvera.it.com", label: "raulvera.it.com" });
    expect(contactLink("http://example.com/me")).toEqual({ href: "http://example.com/me", label: "http://example.com/me" });
  });

  it("shows a LinkedIn profile as “LinkedIn”", () => {
    expect(contactLink("https://www.linkedin.com/in/juan-raul-vera-pineda/")).toEqual({
      href: "https://www.linkedin.com/in/juan-raul-vera-pineda/",
      label: "LinkedIn",
    });
    expect(contactLink("mx.linkedin.com/in/someone")?.label).toBe("LinkedIn");
  });

  it("leaves email, phone, place and age as text", () => {
    for (const item of ["raul.vera.isc@gmail.com", "+52 442 377 35 86", "Querétaro, México", "Age 41"]) expect(contactLink(item)).toBeNull();
  });

  it("puts the links in the contact line", () => {
    render(<ContactLine items={["raul.vera.isc@gmail.com", "raulvera.it.com", "https://www.linkedin.com/in/juan-raul-vera-pineda/"]} />);
    expect(screen.getByRole("link", { name: "LinkedIn" })).toHaveAttribute("href", "https://www.linkedin.com/in/juan-raul-vera-pineda/");
    expect(screen.getByRole("link", { name: "raulvera.it.com" })).toHaveAttribute("href", "https://raulvera.it.com");
    expect(screen.queryByRole("link", { name: /gmail/ })).not.toBeInTheDocument();
  });
});

describe("justified body text", () => {
  it("marks the page when the theme justifies, and only then", () => {
    const editorial = BUILT_IN_THEMES[0];
    const { rerender } = render(<DocumentPage theme={resolveTheme(editorial)} paper="A4" dir="ltr" label="Resume">
        <p>Text</p>
      </DocumentPage>);
    expect(screen.getByLabelText("Resume").className).not.toMatch(/justified/);
    rerender(<DocumentPage theme={resolveTheme({ ...editorial, bodyAlign: "JUSTIFIED" })} paper="A4" dir="ltr" label="Resume">
        <p>Text</p>
      </DocumentPage>);
    expect(screen.getByLabelText("Resume").className).toMatch(/justified/);
  });
});
