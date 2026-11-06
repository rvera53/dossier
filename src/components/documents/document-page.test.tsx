import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { BUILT_IN_THEMES, resolveTheme } from "@/lib/themes";

import { ContactLine, DocumentPage } from "./document-page";

describe("contact details as links", () => {
  it("shows a LinkedIn profile as “LinkedIn” and other addresses as written", () => {
    render(<ContactLine items={["raul.vera.isc@gmail.com", "raulvera.it.com", "https://www.linkedin.com/in/juan-raul-vera-pineda/", "mx.linkedin.com/in/someone", "Querétaro, México"]} />);
    const linkedIn = screen.getAllByRole("link", { name: "LinkedIn" });
    expect(linkedIn.map((link) => link.getAttribute("href"))).toEqual(["https://www.linkedin.com/in/juan-raul-vera-pineda/", "https://mx.linkedin.com/in/someone"]);
    expect(screen.getByRole("link", { name: "raulvera.it.com" })).toHaveAttribute("href", "https://raulvera.it.com/");
    expect(screen.getByRole("link", { name: "raul.vera.isc@gmail.com" })).toHaveAttribute("href", "mailto:raul.vera.isc@gmail.com");
    expect(screen.queryByRole("link", { name: /Querétaro/ })).not.toBeInTheDocument();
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
