export function classifyReply(text){
 const t=String(text||"").toLowerCase();
 const rules=[
  ["opt_out",/pare de (me )?(mandar|enviar)|remova (meu )?contato|não me (mande|envie)|nao me (mande|envie)|não quero receber/],
  ["not_interested",/sem interesse|não tenho interesse|nao tenho interesse|não queremos|nao queremos|não preciso|nao preciso/],
  ["price_objection",/muito caro|está caro|esta caro|fora do (meu )?orçamento|sem verba|sem orçamento/],
  ["timing_objection",/outro momento|mês que vem|mes que vem|ano que vem|agora não|agora nao|mais pra frente|depois das férias/],
  ["existing_provider",/já temos (site|agência|agencia|fornecedor)|já possuo site|já tenho site|temos agência|temos agencia/],
  ["positive_intent",/tenho interesse|gostei|quero saber|me explica|quanto custa|qual o valor|pode mostrar|envia a prévia|manda a prévia|marcar (uma )?reunião/]
 ];
 for(const [category,pattern] of rules)if(pattern.test(t))return category;
 return "needs_review";
}
