export async function readPlaceSearchStream(filters, { signal, onEvent, fetchImpl = fetch } = {}) {
  const response = await fetchImpl("/api/places/search", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(filters),
    cache: "no-store",
    signal,
  });
  if (!response.ok || !response.body) throw new Error("Não foi possível iniciar a busca.");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "", phase = "initial";
  const consume = line => {
    if (!line.trim()) return;
    const event = JSON.parse(line);
    if (phase === "done") throw new Error("Resposta de busca inválida.");
    if (event.type === "base" && phase === "initial" && Array.isArray(event.result?.results)) phase = "base";
    else if (event.type === "lead" && phase === "base" && event.item?.placeId) {}
    else if (event.type === "done" && phase === "base" && Array.isArray(event.result?.results)) phase = "done";
    else if (event.type === "error") throw new Error(event.phase === "enrichment" ? "Pesquisa complementar interrompida." : "Não foi possível consultar os estabelecimentos.");
    else throw new Error("Resposta de busca inválida.");
    onEvent(event);
  };
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let newline;
      while ((newline = buffer.indexOf("\n")) !== -1) {
        consume(buffer.slice(0, newline));
        buffer = buffer.slice(newline + 1);
      }
      if (buffer.length > 20_000_000) throw new Error("Resposta de busca excedeu o limite.");
    }
    buffer += decoder.decode();
    if (buffer.trim()) consume(buffer);
    if (phase !== "done") throw new Error("Conexão de pesquisa encerrada antes da conclusão.");
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

export function mergePlaceUpdate(items, item) {
  return items.map(current => current.placeId === item.placeId ? { ...current, ...item } : current);
}
