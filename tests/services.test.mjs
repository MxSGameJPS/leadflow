import { gradeFromScore, autoScore, waNorm } from "../src/services/leads/scoring.js";
import { bayesianRating, calculateOpportunityScore } from "../src/services/leads/opportunityScoring.js";
import { calculateSalesQualification } from "../src/services/leads/salesQualification.js";
import { recommend, defaultLanding } from "../src/services/leads/recommend.js";
import { buildMessages, waFor, msgKindForStage } from "../src/services/leads/messages.js";
import { regionFromPhone, cityFromText } from "../src/services/leads/location.js";
import { STAGES, NEXT } from "../src/services/leads/stages.js";
import { evidenceDecision, scoreEvidence } from "../src/services/leads/evidenceLedger.js";
import { automationEvent, evaluateAutomationConditions, runAutomationRules } from "../src/services/automation/automationEngine.js";
import { operationalRisk } from "../src/services/leads/operationalRisk.js";
import { normalizeCustomFieldDefinitions, normalizeCustomFieldValues, validateCustomFieldValue } from "../src/services/leads/customFields.js";
import { daysInCurrentStage, leadInactivity, pipelineForecast, pipelineStage, weightedPipelineValue } from "../src/services/leads/pipelineIntelligence.js";
import { parseLeads } from "../src/services/imports/parseLeads.js";
import { getIbgeStateId, normalizeIbgeCities } from "../src/services/locations/ibge.js";
import { classifyWebsite, isPossibleWhatsApp, normalizeGooglePlace } from "../src/services/places/googlePlaces.js";
import { depthForCount, distanceMeters, normalizeScraperPlace, parseCompleteAddress, parseScraperCsv, rowMatchesRequestedCity, rowWithinRadius } from "../src/services/places/googleMapsScraper.js";
import { buildPlacesCsv, placesCsvFilename } from "../src/services/exports/placeResultsCsv.js";
import { buildLeadsJson, buildLeadsVCard, leadExportFilename } from "../src/services/exports/leadExports.js";

let pass = 0, fail = 0;
function t(name, cond) { if (cond) pass++; else { fail++; console.error("FAIL:", name); } }

t("gradeFromScore 75=A", gradeFromScore(75) === "A");
t("gradeFromScore 55=B", gradeFromScore(55) === "B");
t("gradeFromScore 40=C", gradeFromScore(40) === "C");
t("gradeFromScore 10=D", gradeFromScore(10) === "D");
t("waNorm 47 -> 13 digitos", waNorm("(47) 99885-5512") === "5547998855512");
t("waNorm curto -> null", waNorm("123") === null);
const bayesTiny = bayesianRating(5, 1);
const bayesEstablished = bayesianRating(4.7, 500);
t("Bayes reduz confiança de 5 estrelas com uma avaliação", bayesTiny < 4.1);
t("Bayes preserva reputação consolidada", bayesEstablished > 4.6);
const opportunityA = calculateOpportunityScore({ phone: "(55) 99944-3944", address: "Centro", rating: 4.8, reviews: 500, presence: { hasOwnSite: false, weak: true, type: "Sem presença encontrada" }, country: "BR" });
const opportunityNoise = calculateOpportunityScore({ phone: "(55) 99944-3944", address: "Centro", rating: 5, reviews: 1, presence: { hasOwnSite: false, weak: true, type: "Sem presença encontrada" }, country: "BR" });
t("score considera reputação consolidada", opportunityA.score > opportunityNoise.score);
t("score retorna fatores explicáveis", opportunityA.factors.some(item => item.includes("Reputação consolidada")));
const qualificationAuto = calculateSalesQualification({ name: "Loja Teste", site: null, weakSite: true, problem: "Sem site próprio", stage: "novo" }, {});
t("qualificação BANT usa necessidade real sem inventar orçamento", qualificationAuto.breakdown.need.score >= 15 && qualificationAuto.breakdown.budget.score === 0);
const qualificationStrong = calculateSalesQualification({ name: "Loja Teste", site: null, weakSite: true, stage: "negociacao", proposalValue: 1500 }, {
  budgetStatus: "high",
  authorityStatus: "high",
  decisionMaker: true,
  needStatus: "high",
  timelineStatus: "high",
  metrics: "Mais contatos diretos",
  decisionCriteria: "Prazo e facilidade de contato",
  decisionProcess: "Proprietário decide após demonstração",
  championStatus: "high",
});
t("qualificação forte alcança nota A", qualificationStrong.score >= 75 && qualificationStrong.grade === "A");
t("MEDDIC mede completude do processo", qualificationStrong.meddic.overall >= 80);
t("regionFromPhone 47 -> Joinville", /Joinville/.test(regionFromPhone("+5547999065600")));
t("cityFromText joinville", cityFromText("loja em Joinville SC") === "Joinville/SC");
t("STAGES tem 10 colunas incluindo Erro", STAGES.length === 10 && STAGES.some(stage => stage.id === "erro" && stage.label === "Erro"));
t("NEXT com_resposta -> proposta", NEXT.com_resposta === "proposta");
t("msgKind rejeitada = recovery", msgKindForStage("proposta_rejeitada") === "recovery");
t("msgKind sem_resposta = followup", msgKindForStage("sem_resposta") === "followup");

const lg = { source: "Google Maps", name: "San Giovanni", grade: "A", segment: "Pizzaria", weakSite: true, googleRating: "4.7", googleReviews: "141", city: "Dois Irmãos", whatsapp: "5551999999999", offer: "Site institucional + cardápio digital" };
t("recommend A maps = landing", recommend(lg).type === "landing");
t("defaultLanding = todo", defaultLanding(lg) === "todo");
const m = buildMessages(lg);
t("msg initial cita nome", m.initial.includes("San Giovanni"));
t("msg initial tem 4.7 estrela", m.initial.includes("4.7★"));
t("msg última tentativa encerra sem insistir", m.last_attempt.includes("última mensagem") && m.last_attempt.includes("encerrar o contato"));
t("waFor codifica wa.me", waFor(lg, "initial").startsWith("https://wa.me/5551999999999?text="));
t("waFor aceita última tentativa", decodeURIComponent(waFor(lg, "last_attempt")).includes("última mensagem"));

const csv = "Nome da empresa,Segmento,Telefone,Nota no Google\nBar do Ze,Bar,(47) 99999-9999,4.5\n";
const parsed = parseLeads(csv, "x.csv");
t("parseLeads 1 lead", parsed.length === 1);
t("parsed nome", parsed[0].name === "Bar do Ze");
t("parsed whatsapp", parsed[0].whatsapp === "5547999999999");
t("parsed location por DDD", /DDD 47|Joinville/.test(parsed[0].location));
t("parsed grade calculado", ["A", "B", "C", "D"].includes(parsed[0].grade));

t("IBGE mapeia RS para 43", getIbgeStateId("rs") === 43);
const normalizedCities = normalizeIbgeCities([{ nome: "Santa Maria" }, { nome: "Dois Irmãos" }, { nome: "Santa Maria" }, { nome: "" }]);
t("IBGE ordena e remove cidades duplicadas", normalizedCities.join("|") === "Dois Irmãos|Santa Maria");

t("classifica Instagram como presença fraca", classifyWebsite("https://www.instagram.com/exemplo").weak === true);
t("classifica domínio próprio", classifyWebsite("https://exemplo.com.br").hasOwnSite === true);
t("celular brasileiro pode ter WhatsApp", isPossibleWhatsApp("(55) 99944-3944", "BR") === true);
t("telefone fixo não vira possível WhatsApp", isPossibleWhatsApp("(55) 3025-7875", "BR") === false);

const place = normalizeGooglePlace({
  id: "ChIJteste",
  displayName: { text: "Restaurante Teste" },
  formattedAddress: "Rua Teste, 10 - Centro",
  nationalPhoneNumber: "(55) 99944-3944",
  websiteUri: "https://www.instagram.com/restaurante-teste",
  rating: 4.8,
  userRatingCount: 800,
  googleMapsUri: "https://maps.google.com/?cid=1",
}, { country: "BR", state: "RS", city: "Santa Maria", category: "Restaurante" });

t("normaliza Place ID", place.externalId === "ChIJteste");
t("normaliza possível WhatsApp sem confirmar", place.possibleWhatsApp === true && place.whatsapp === null);
t("normaliza presença fraca", place.weakSite === true && place.hasOwnSite === false);
t("normaliza score e nota", place.score >= 80 && place.grade === "A");
t("fonte normalizada como Google Maps", place.source === "Google Maps");

const scraperRows = parseScraperCsv('title,phone,emails,website,category,address,review_rating,review_count,link,place_id,latitude,longitude,complete_address\n"Restaurante, Scraper","(55) 99944-3944","contato@teste.com; financeiro@teste.com",https://teste.com,Restaurante,"Rua B, 20 - Centro, Santa Maria - RS",4.7,220,https://maps.google.com/?cid=2,ChIJscraper,-29.6842,-53.8069,"{""city"":""Santa Maria"",""state"":""Rio Grande do Sul"",""country"":""Brasil""}"\n');
t("parser do scraper preserva campos entre aspas", scraperRows.length === 1 && scraperRows[0].title === "Restaurante, Scraper" && scraperRows[0].address.includes("Santa Maria"));
t("parser lê complete_address", parseCompleteAddress(scraperRows[0].complete_address).city === "Santa Maria");
t("filtro aceita cidade real pesquisada", rowMatchesRequestedCity(scraperRows[0], { city: "Santa Maria" }) === true);
t("filtro rejeita outra cidade", rowMatchesRequestedCity({ ...scraperRows[0], complete_address: '{"city":"Itaara"}', address: "Rua X, Itaara - RS" }, { city: "Santa Maria" }) === false);
t("fallback de cidade usa endereço quando complete_address falta", rowMatchesRequestedCity({ address: "Av. Brasil, 100 - Centro, Ivoti - RS" }, { city: "Ivoti" }) === true);
t("distância geográfica calcula metros", distanceMeters(-29.591, -51.160, -29.591, -51.160) < 1);
t("raio aceita resultado próximo", rowWithinRadius({ latitude: -29.591, longitude: -51.160 }, { lat: -29.591, lon: -51.160 }, 10000) === true);
t("raio rejeita resultado muito distante", rowWithinRadius({ latitude: -29.460, longitude: -49.930 }, { lat: -29.591, lon: -51.160 }, 10000) === false);
const scrapedPlace = normalizeScraperPlace(scraperRows[0], { country: "BR", state: "RS", city: "Santa Maria", category: "Restaurante" });
t("scraper normaliza place id", scrapedPlace.placeId === "ChIJscraper");
t("scraper captura primeiro email", scrapedPlace.email === "contato@teste.com");
t("scraper mantém fonte Google Maps", scrapedPlace.source === "Google Maps");
const previousDepth = process.env.GOOGLE_MAPS_SCRAPER_DEPTH;
delete process.env.GOOGLE_MAPS_SCRAPER_DEPTH;
t("profundidade cresce com quantidade sem expandir demais", depthForCount(20) === 2 && depthForCount(40) === 3 && depthForCount(60) === 4);
if (previousDepth == null) delete process.env.GOOGLE_MAPS_SCRAPER_DEPTH; else process.env.GOOGLE_MAPS_SCRAPER_DEPTH = previousDepth;

const exportedCsv = buildPlacesCsv([{ ...place, email: "contato@teste.com", placeId: place.externalId, name: "=EMPRESA TESTE" }], { country: "BR", state: "RS", city: "Santa Maria", category: "Restaurante", neighborhood: "Centro" });
t("export CSV inclui BOM para Excel", exportedCsv.charCodeAt(0) === 0xFEFF);
t("export CSV separa por ponto e vírgula", exportedCsv.includes(";"));
t("export CSV identifica WhatsApp como não confirmado", exportedCsv.includes("Sim — não confirmado"));
t("export CSV inclui email", exportedCsv.includes("contato@teste.com"));
t("export CSV neutraliza fórmula de planilha", exportedCsv.includes("'=EMPRESA TESTE"));
t("nome do arquivo inclui categoria e cidade", placesCsvFilename({ category: "Restaurante", city: "Santa Maria" }, "selecionados", new Date("2026-07-29T12:00:00Z")) === "leadflow_restaurante_santa-maria_selecionados_2026-07-29.csv");

const jsonExport = JSON.parse(buildLeadsJson([{ id: "1", name: "Empresa Teste", phone: "(55) 99944-3944", email: "oi@teste.com", stage: "novo" }]));
t("export JSON preserva leads", jsonExport.count === 1 && jsonExport.leads[0].name === "Empresa Teste");
const vcardExport = buildLeadsVCard([{ id: "1", name: "Empresa Teste", phone: "(55) 99944-3944", email: "oi@teste.com", city: "Ivoti", location: "RS" }]);
t("export vCard cria contato compatível", vcardExport.includes("BEGIN:VCARD") && vcardExport.includes("FN:Empresa Teste") && vcardExport.includes("TEL;TYPE=CELL:+5555999443944"));
t("nome de exportação usa formato correto", leadExportFilename("vcf", "Base Filtrada", new Date("2026-09-29T12:00:00Z")) === "leadflow_base-filtrada_2026-09-29.vcf");

console.log("\n" + pass + " passaram, " + fail + " falharam");
process.exit(fail ? 1 : 0);

const weightedLead={id:"forecast_1",stage:"negociacao",proposalValue:2000,createdAt:"2026-09-01T10:00:00.000Z",updatedAt:"2026-09-20T10:00:00.000Z"};
t("pipeline usa probabilidade por etapa",pipelineStage("negociacao").probability===75);
t("pipeline calcula valor ponderado",weightedPipelineValue(weightedLead)===1500);
const stale=leadInactivity(weightedLead,{lastContactAt:"2026-09-20T10:00:00.000Z"},new Date("2026-09-29T12:00:00.000Z"));
t("pipeline detecta lead estagnado por SLA da etapa",stale.stale===true&&stale.days===9);
const forecast=pipelineForecast([weightedLead,{id:"won_1",stage:"ganho",proposalValue:1000,updatedAt:"2026-09-29T10:00:00.000Z"}],{forecast_1:{lastContactAt:"2026-09-20T10:00:00.000Z"}});
t("forecast separa aberto ponderado e ganho",forecast.openValue===2000&&forecast.weightedValue===1500&&forecast.wonValue===1000);

const stageClockLead={id:"velocity_1",stage:"proposta",createdAt:"2026-09-01T10:00:00.000Z",updatedAt:"2026-09-28T10:00:00.000Z"};
t("pipeline calcula dias na etapa pelo relogio comercial",daysInCurrentStage(stageClockLead,{stageEnteredAt:"2026-09-20T10:00:00.000Z"},new Date("2026-09-29T12:00:00.000Z"))===9);
const stageStuck=leadInactivity(stageClockLead,{lastContactAt:"2026-09-28T10:00:00.000Z",stageEnteredAt:"2026-09-20T10:00:00.000Z"},new Date("2026-09-29T12:00:00.000Z"));
t("contato recente nao mascara lead travado na etapa",stageStuck.stale===true&&stageStuck.reason==="stage_stuck"&&stageStuck.stageDays===9);

const verifiedEvidence=scoreEvidence([{kind:"business.official",detail:"Site oficial informa o dado"}]);
t("evidencia primaria forte verifica fato",verifiedEvidence.band==="verified"&&verifiedEvidence.hasPrimary===true);
const inferredEvidence=evidenceDecision([{kind:"ai.inference",detail:"Modelo inferiu pelo contexto"}]);
t("inferencia isolada da IA nao vira fato do CRM",inferredEvidence.action==="discard");
const suggestedEvidence=evidenceDecision([{kind:"website.cited_claim",detail:"Página externa afirma o dado",sourceUrl:"https://example.com"}]);
t("evidencia intermediaria vira sugestao humana",suggestedEvidence.action==="suggest"&&suggestedEvidence.band==="probable");
const contradictedEvidence=scoreEvidence([{kind:"business.official",detail:"Fonte oficial A"},{kind:"contradiction",detail:"Outra fonte discorda"}]);
t("contradicao impede verificacao automatica",contradictedEvidence.band!=="verified"&&contradictedEvidence.contradicted===true);

t("automacao avalia condicoes AND",evaluateAutomationConditions([{field:"lead.stage",op:"eq",value:"proposta"},{field:"lead.score",op:"gte",value:70}],{lead:{stage:"proposta",score:82}})===true);
const automationRuns=await runAutomationRules({event:automationEvent("lead.stage_changed"),rules:[{id:"rule_1",name:"Criar follow-up",active:true,trigger:"lead.stage_changed",conditions:[{field:"lead.stage",op:"eq",value:"proposta"}],actions:[{type:"mark"}]}],context:{lead:{stage:"proposta"}},actions:{mark:async()=>({ok:true})}});
t("automacao executa acao registrada",automationRuns.length===1&&automationRuns[0].status==="success");
const loopBlocked=await runAutomationRules({event:automationEvent("lead.stage_changed",{}, {causedByRule:"rule_1"}),rules:[{id:"rule_1",active:true,trigger:"lead.stage_changed",actions:[{type:"mark"}]}],context:{},actions:{mark:async()=>({ok:true})}});
t("automacao bloqueia loop regra para regra",loopBlocked[0]?.reason==="caused_by_rule");
const noNext=operationalRisk({stage:"contatado",nextAction:"",followUpAt:"",createdAt:"2026-09-28T10:00:00.000Z",updatedAt:"2026-09-28T10:00:00.000Z"},{},new Date("2026-09-29T12:00:00.000Z"));
t("radar prioriza demanda aberta sem proximo passo",noNext.bucket==="no_next_action"&&noNext.priority===100);
const inFlight=operationalRisk({stage:"contatado",nextAction:"Retornar",followUpAt:"2026-10-02",createdAt:"2026-09-28T10:00:00.000Z",updatedAt:"2026-09-28T10:00:00.000Z"},{},new Date("2026-09-29T12:00:00.000Z"));
t("radar reconhece follow-up futuro como em voo",inFlight.bucket==="in_flight");

const customDefs=normalizeCustomFieldDefinitions([{name:"Funcionários",label:"Funcionários",type:"number",required:true},{name:"concorrente atual",label:"Concorrente atual",type:"select",options:["Nenhum","Agência","Freelancer"]}]);
t("campos customizados normalizam chaves estaveis",customDefs[0].name==="funcion_rios"||customDefs[0].name==="funcionrios");
const customValues=normalizeCustomFieldValues(customDefs,{[customDefs[0].name]:"25",concorrente_atual:"Agência"});
t("campos customizados validam e convertem tipos",customValues.valid===true&&customValues.values[customDefs[0].name]===25&&customValues.values.concorrente_atual==="Agência");
t("select customizado rejeita valor fora das opcoes",validateCustomFieldValue(customDefs[1],"ERP desconhecido").valid===false);
t("campo customizado obrigatorio acusa ausencia",normalizeCustomFieldValues(customDefs,{concorrente_atual:"Nenhum"}).valid===false);
