import "server-only";

import type { PortalAdapter } from "../engine";
import { computrabajoAdapter } from "./computrabajo";
import { linkedinAdapter } from "./linkedin";

// Portals read in code instead of by the engine (local change), for sites
// whose result pages a config can't read. Each still needs its config
// installed (portals/local in this repository), which names it, says where
// it searches and which hosts it reaches, and switches it on in Settings.

const CODE_ADAPTERS: ReadonlyMap<string, PortalAdapter> = new Map([linkedinAdapter, computrabajoAdapter].map((adapter) => [adapter.id, adapter]));

/** The adapter in code for a portal id, if it has one. */
export const codeAdapter = (id: string): PortalAdapter | undefined => CODE_ADAPTERS.get(id);
