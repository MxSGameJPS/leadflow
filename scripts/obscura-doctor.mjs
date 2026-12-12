import nextEnv from "@next/env";
import { readWithObscura } from "../src/services/places/websiteEnrichment.js";

nextEnv.loadEnvConfig(process.cwd(),true);
try {
  const page=await readWithObscura("https://example.com/");
  if (!page || typeof page.title!=="string" || !page.title.includes("Example Domain") || typeof page.text!=="string" || !page.text.includes("Example Domain") || new URL(page.url).hostname!=="example.com" || !Array.isArray(page.phones)) {
    throw new Error("Resposta do Obscura incompatível com o formato de extração esperado.");
  }
  console.log("[Obscura] Navegação e extração JSON verificadas.");
  console.log("[LeadFlow] Pesquisa web externa: "+(process.env.BRAVE_SEARCH_API_KEY?.trim()?"configurada (chave não testada; nenhum crédito consumido)":"não configurada; apenas domínios empresariais disponíveis"));
  console.log("[LeadFlow] Enriquecimento: "+(process.env.LEADFLOW_OBSCURA_ENABLED==="false"?"desativado":"ativado"));
} catch {
  console.error("[Obscura] Não foi possível validar a navegação e a extração JSON. Confira obscura --version, OBSCURA_BIN, acesso a example.com e a versão instalada.");
  process.exitCode=1;
}
