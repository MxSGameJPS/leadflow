import { createPlaceSearchStream } from "../../../../services/places/progressiveSearch.js";
import { validateFilters } from "../../../../services/places/googlePlaces.js";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request) {
  let filters;
  try {
    const input = await request.json();
    filters = validateFilters(input);
  } catch {
    return Response.json({ error: "Filtros de pesquisa inválidos." }, { status: 400 });
  }
  return new Response(createPlaceSearchStream(filters, { signal: request.signal }), {
    headers: {
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "Cache-Control": "no-store, no-transform",
      "X-Accel-Buffering": "no",
    },
  });
}
