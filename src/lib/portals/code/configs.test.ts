import { describe, expect, it } from "vitest";

import computrabajo from "../../../../portals/local/computrabajo.json";
import linkedin from "../../../../portals/local/linkedin.json";
import weworkremotely from "../../../../portals/local/weworkremotely.json";
import { parsePortalConfig } from "../format";
import { codeAdapter } from ".";

// The configs of the portals this install adds (local change), which Settings → Add portal takes.

describe("the local portals' configs", () => {
  it("are valid, with the ids their postings were stored under", () => {
    for (const config of [linkedin, computrabajo, weworkremotely]) expect(parsePortalConfig(config)).toMatchObject({ ok: true });
    expect([linkedin.id, computrabajo.id, weworkremotely.id]).toEqual(["LINKEDIN", "COMPUTRABAJO", "WEWORKREMOTELY"]);
  });

  it("have an adapter in code for the sites a config can't read, and none for the feed", () => {
    expect(codeAdapter("LINKEDIN")?.id).toBe("LINKEDIN");
    expect(codeAdapter("COMPUTRABAJO")?.id).toBe("COMPUTRABAJO");
    expect(codeAdapter("WEWORKREMOTELY")).toBeUndefined();
  });
});
