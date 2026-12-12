import nextEnv from "@next/env";
import { readWithObscura, websiteSearchProvider } from "../src/services/places/websiteEnrichment.js";

import { searchExaWebsiteUrls } from "../src/services/places/exaWebsiteSearch.js";

nextEnv.loadEnvConfig(process.cwd(),true);
try {
  const page=await readWithObscura("https://example.com/");
  if (!page || typeof page.title!=="string" || !page.title.includes("Example Domain") || typeof page.text!=="string" || !page.text.trim() || new URL(page.url).hostname!=="example.com" || !Array.isArray(page.phones)) {
    throw new Error("Resposta do Obscura incompatível com o formato de extração esperado.");
  }
  console.log("[Obscura] Navegação e extração JSON verificadas.");
  const provider = websiteSearchProvider();
  console.log("[LeadFlow] Pesquisa web externa: "+(provider === "none" ? "não configurada; apenas domínios empresariais disponíveis" : provider + " configurado (conexão ainda não validada)"));
  console.log("[LeadFlow] Enriquecimento: "+(process.env.LEADFLOW_OBSCURA_ENABLED==="false"?"desativado":"ativado"));
} catch (error) {
  const code = typeof error?.code === "string" && /^[A-Z_0-9]+$/.test(error.code) ? error.code : "";
  const detail = error instanceof SyntaxError ? "Saída do navegador não é JSON válido." : code === "ENOENT" ? "Executável não encontrado pelo Node.js; confira OBSCURA_BIN e PATH." : error?.killed || code === "ETIMEDOUT" ? "Tempo limite de execução excedido." : error?.message === "Resposta do Obscura incompatível com o formato de extração esperado." ? error.message : typeof error?.code === "number" ? "Obscura encerrou com código " + error.code + "." : "Falha ao executar ou validar a resposta do navegador.";
  console.error("[Obscura] " + detail);
  console.error("[Obscura] Confira obscura --version, OBSCURA_BIN e acesso a example.com.");
  process.exitCode=1;
}

if (!process.exitCode && process.argv.includes("--search")) {
  if (websiteSearchProvider() !== "exa") {
    console.error("[Exa] Configure LEADFLOW_WEBSITE_SEARCH_PROVIDER=exa antes de testar.");
    process.exitCode = 1;
  } else {
    try {
      const urls = await searchExaWebsiteUrls({name:"Example Domain",city:"",location:""});
      console.log("[Exa] Pesquisa real concluída: "+urls.length+" URLs candidatas.");
    } catch (error) {
      const code = typeof error?.code === "string" && /^[A-Z_0-9]+$/.test(error.code) ? " (" + error.code + ")" : "";
      const detail = error?.code === "EXA_NO_URLS" ? "Resposta sem URLs reconhecíveis." : error?.code === "EXA_PROTOCOL_ERROR" ? "O servidor retornou um erro de protocolo." : error?.code === "COMMAND_TIMEOUT" ? "Tempo limite da consulta excedido." : error?.code === "COMMAND_NOT_FOUND" ? "MCPorter não encontrado." : "Falha de execução da consulta.";
      console.error("[Exa] "+detail+code+" Confira MCPorter, configuração do servidor exa, conexão e limites do serviço.");
      process.exitCode=1;
    }
  }
}
