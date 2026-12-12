import nextEnv from "@next/env";
import { readWithObscura } from "../src/services/places/websiteEnrichment.js";

nextEnv.loadEnvConfig(process.cwd(),true);
try {
  const page=await readWithObscura("https://example.com/");
  if (!page || typeof page.title!=="string" || !page.title.includes("Example Domain") || typeof page.text!=="string" || !page.text.trim() || new URL(page.url).hostname!=="example.com" || !Array.isArray(page.phones)) {
    throw new Error("Resposta do Obscura incompatível com o formato de extração esperado.");
  }
  console.log("[Obscura] Navegação e extração JSON verificadas.");
  console.log("[LeadFlow] Pesquisa web externa: "+(process.env.BRAVE_SEARCH_API_KEY?.trim()?"configurada (chave não testada; nenhum crédito consumido)":"não configurada; apenas domínios empresariais disponíveis"));
  console.log("[LeadFlow] Enriquecimento: "+(process.env.LEADFLOW_OBSCURA_ENABLED==="false"?"desativado":"ativado"));
} catch (error) {
  const code = typeof error?.code === "string" && /^[A-Z_0-9]+$/.test(error.code) ? error.code : "";
  const detail = error instanceof SyntaxError ? "Saída do navegador não é JSON válido." : code === "ENOENT" ? "Executável não encontrado pelo Node.js; confira OBSCURA_BIN e PATH." : error?.killed || code === "ETIMEDOUT" ? "Tempo limite de execução excedido." : error?.message === "Resposta do Obscura incompatível com o formato de extração esperado." ? error.message : typeof error?.code === "number" ? "Obscura encerrou com código " + error.code + "." : "Falha ao executar ou validar a resposta do navegador.";
  console.error("[Obscura] " + detail);
  console.error("[Obscura] Confira obscura --version, OBSCURA_BIN e acesso a example.com.");
  process.exitCode=1;
}
