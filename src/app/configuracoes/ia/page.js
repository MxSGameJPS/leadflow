import Link from "next/link";
import CommercialAISettings from "../../../components/CommercialAISettings/CommercialAISettings.jsx";
import {specialistStatus} from "../../../services/ai/commercialClient.js";
import AISettings from "../../../components/AISettings/AISettings.jsx";
import { listProvidersPublic } from "../../../services/ai/providerService.js";

export const dynamic = "force-dynamic";

export default async function AISettingsPage() {
  let providers = [];
  let error = "";
  try {
    providers = await listProvidersPublic();
  } catch (cause) {
    error = "Erro ao carregar as configurações de IA: " + cause.message;
  }
  let specialists=[];try{specialists=await specialistStatus()}catch{}
  return <><p><Link href="/configuracoes/whatsapp">Configurações do WhatsApp e sincronização de conversas</Link></p><CommercialAISettings initial={specialists}/><AISettings initialProviders={providers} initialError={error} /></>;
}
