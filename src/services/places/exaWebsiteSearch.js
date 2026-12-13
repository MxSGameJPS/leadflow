import { runIntentCommand } from "../intent/commandRunner.js";
import { cleanIntentQuery } from "../intent/intentQueries.js";

export const WEBSITE_SEARCH_OBJECTIVE = "Find official business websites matching the business name and locality. Prioritize first-party websites and contact pages. Exclude social networks, directories, business listing profiles, health registries, appointment marketplaces and unrelated companies. A page describing a business on a third-party domain is not its official website. Exclude affiliate profiles, franchise locators, branch directories and pages hosted by a parent brand rather than the local establishment. Prefer distinct official website hosts instead of duplicate pages. Return the original source URLs.";

export function extractExaResultUrls(output) {
  const urls = [];
  const collect = (value, depth = 0) => {
    if (depth > 6 || urls.length >= 20 || value == null) return;
    if (typeof value === "string") {
      let parsed;
      let validJson = false;
      try {
        parsed = JSON.parse(value);
        validJson = true;
      } catch (error) {
        if (!(error instanceof SyntaxError)) throw error;
      }
      if (validJson) {
        collect(parsed, depth + 1);
        return;
      }
      for (const match of value.matchAll(/^\s*(?:URL|Url|url)\s*:\s*(https?:\/\/[^\s<>]+)\s*$/gm)) {
        urls.push(match[1]);
        if (urls.length >= 20) break;
      }
      return;
    }
    if (Array.isArray(value)) {
      for (const item of value.slice(0, 20)) collect(item, depth + 1);
      return;
    }
    if (typeof value !== "object") return;
    if (value.isError || value.issue || value.error) throw Object.assign(new Error("Exa retornou uma falha de pesquisa."), { code: "EXA_PROTOCOL_ERROR" });
    if (typeof value.url === "string") urls.push(value.url);
    for (const key of ["results", "content", "structuredContent", "result", "data"]) {
      if (value[key] != null) collect(value[key], depth + 1);
    }
    if (value.type === "text" && typeof value.text === "string") collect(value.text, depth + 1);
  };
  collect(String(output || "").slice(0, 2_000_000));
  return [...new Set(urls)].slice(0, 20);
}

export async function searchExaWebsiteUrls(lead, { run = runIntentCommand, signal, timeoutMs = 45000 } = {}) {
  signal?.throwIfAborted();
  const query = cleanIntentQuery([lead.name, lead.city, lead.location, "site oficial"].filter(Boolean).join(" "), 220);
  if (!query) return [];
  const result = await run("mcporter", ["call", "exa.web_search_exa", "query=" + query, "numResults=5", "objective=" + WEBSITE_SEARCH_OBJECTIVE, "--output", "json"], { timeoutMs: Math.max(1000, Math.min(45000, timeoutMs)), signal, env: { MCPORTER_OAUTH_NO_BROWSER: "1" } });
  signal?.throwIfAborted();
  const urls = extractExaResultUrls(result.stdout);
  if (!urls.length) {
    throw Object.assign(new Error("Exa não retornou URLs no formato esperado."), { code: "EXA_NO_URLS" });
  }
  return urls;
}
