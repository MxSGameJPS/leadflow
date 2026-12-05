import ConversationRecovery from "../../../components/ConversationRecovery/ConversationRecovery.jsx";
export const dynamic="force-dynamic";
export default function WhatsAppSettingsPage(){
 return <main><h1>WhatsApp — histórico comercial</h1><p>O webhook é a fonte em tempo real. Use a sincronização para recuperar mensagens armazenadas durante interrupções. Ela não garante cobertura completa.</p><ConversationRecovery/></main>;
}
