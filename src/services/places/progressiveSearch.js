import { searchBasePlaces } from "./placeSearch.js";
import { enrichPlaceResults } from "./websiteEnrichment.js";
import { uniquePlaces } from "./searchResults.js";

export function createPlaceSearchStream(filters, { signal, baseSearch = searchBasePlaces, enrich = enrichPlaceResults } = {}) {
  const lifetime = new AbortController();
  const abort = () => lifetime.abort();
  if (signal?.aborted) abort();
  else signal?.addEventListener("abort", abort, { once: true });
  const encoder = new TextEncoder();
  let closed = false;
  return new ReadableStream({
    async start(controller) {
      const emit = event => {
        if (!closed && !lifetime.signal.aborted) controller.enqueue(encoder.encode(JSON.stringify(event) + "\n"));
      };
      let baseReady = false;
      try {
        if (lifetime.signal.aborted) return;
        const base = await baseSearch(filters, { signal: lifetime.signal });
        if (lifetime.signal.aborted) return;
        const results = uniquePlaces(base.results || []);
        const snapshot = { ...base, results, count: results.length };
        emit({ type: "base", result: snapshot });
        baseReady = true;
        const result = await enrich(snapshot, {
          signal: lifetime.signal,
          onProgress: item => emit({ type: "lead", item }),
        });
        emit({ type: "done", result });
      } catch {
        emit({ type: "error", phase: baseReady ? "enrichment" : "base" });
      } finally {
        signal?.removeEventListener("abort", abort);
        if (!closed) { closed = true; controller.close(); }
      }
    },
    cancel() {
      closed = true;
      abort();
      signal?.removeEventListener("abort", abort);
    },
  });
}
