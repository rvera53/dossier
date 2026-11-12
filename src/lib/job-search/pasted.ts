import type { JobSourceAdapter } from "./adapter";

/**
 * Local change: postings pasted or fetched in New application and kept in
 * Saved to be scored. There's nothing to search or ask; the whole text is
 * already kept.
 */
export const pasted: JobSourceAdapter<"PASTED"> = {
  source: "PASTED",
  search: async () => ({ postings: [], next: null }),
  details: async (posting) => posting.description || null,
  test: async () => {},
};
