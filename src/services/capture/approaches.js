const text=(value,max=130)=>String(value||"").trim().slice(0,max);
const variants=[
 {id:"diagnostico",label:"Diagnóstico consultivo"},
 {id:"oportunidade",label:"Oportunidade de contato"},
 {id:"autoridade",label:"Autoridade profissional"},
 {id:"black_friday",label:"Black Friday R$ 500 + prévia gratuita"}
];
export const CAPTURE_APPROACHES=variants;

const segmentIdeas=[
 {terms:["barbearia","barbeiro","salao","cabeleireiro"],benefit:"conheçam os serviços e solicitem agendamentos pelo WhatsApp"},
 {terms:["padaria","confeitaria","restaurante","lanchonete","pizzaria","delivery","alimento"],benefit:"facilitar o acesso ao cardápio, aos horários e ao WhatsApp para pedidos"},
 {terms:["oficina","mecanica","auto center","automotivo","carro"],benefit:"apresentar os serviços e facilitar pedidos de orçamento e agendamento"},
 {terms:["advogado","advocacia","juridico","escritorio de advocacia"],benefit:"organizar informações institucionais e facilitar o primeiro contato, respeitando as regras de publicidade profissional"},
 {terms:["clinica","consultorio","dentista","estetica","saude"],benefit:"apresentar serviços e organizar solicitações de agendamento, sem promessas de resultados"},
 {terms:["pet","veterinaria","banho e tosa"],benefit:"apresentar serviços, localização e formas de agendamento"},
 {terms:["loja","comercio","varejo","moda"],benefit:"organizar produtos, informações comerciais e canais de atendimento"}
];
export function captureSegmentBenefit(lead){
 const segment=String(lead.segment||"").normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase();
 return segmentIdeas.find(group=>group.terms.some(term=>segment.includes(term)))?.benefit||"facilitar o acesso aos serviços e o contato pelo WhatsApp";
}

export function captureApproachForLead(lead,{blackFriday=false}={}){
 if(blackFriday)return "black_friday";
 const seed=String(lead.id||lead.name||"").split("").reduce((acc,ch)=>(acc*31+ch.charCodeAt(0))>>>0,7);
 return variants[seed%3].id;
}
export function buildCaptureMessage(lead,variant=captureApproachForLead(lead)){
 const name=text(lead.name,90)||"seu negócio";
 if(variant==="black_friday"){
  const company=text(lead.name,55)||"sua empresa";
  const benefit=captureSegmentBenefit(lead);
  const seed=String(lead.id||lead.name||"").split("").reduce((acc,ch)=>(acc*31+ch.charCodeAt(0))>>>0,7);
  const options=[
   `Oi! Tudo bem? Vi ${company} no Google e tive uma ideia para ajudar novos clientes a ${benefit}. Posso te mostrar uma prévia gratuita, sem compromisso?`,
   `Olá! Sou Saulo, desenvolvedor. Tenho uma ideia de página para ${company} que pode ajudar clientes a ${benefit}. Posso preparar uma prévia gratuita para você avaliar?`,
   `Oi, tudo bem? Gostaria de te mostrar uma ideia para facilitar que novos clientes ${benefit} em ${company}. Posso preparar uma prévia gratuita para vocês, sem compromisso?`
  ];
  return options[seed%options.length];
 }
 const segment=text(lead.segment,75);
 const city=text(lead.city,70);
 const context=segment?` do setor de ${segment}`:city?` de ${city}`:"";
 const benefit=captureSegmentBenefit(lead);
 if(variant==="diagnostico")return `Olá! Tudo bem? Sou Saulo Pavanello, desenvolvedor de sites e sistemas. Estou entrando em contato com ${name}${context} e queria fazer uma pergunta: como vocês organizam hoje as informações sobre os serviços e o primeiro contato com clientes? Uma página própria pode ${benefit}. Posso preparar uma prévia gratuita de um site para vocês, sem compromisso?`;
 if(variant==="oportunidade")return `Olá, tudo bem? Meu nome é Saulo Pavanello. Estou entrando em contato porque trabalho com páginas que ajudam negócios como ${name} a ${benefit}. Posso criar uma prévia gratuita de um site para vocês avaliarem, sem compromisso?`;
 return `Olá! Sou Saulo Pavanello, trabalho com desenvolvimento de sites e sistemas. Estou apresentando meu trabalho para negócios${context}, como ${name}. Um site próprio pode ${benefit}. Posso preparar uma prévia gratuita de um site para vocês, sem compromisso?`;
}

// O link de portfólio não equivale a uma oferta personalizada.
export function hasPreviewOffer(value){
 const content=String(value||"").normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().replace(/https?:\/\/\S+/g,"");
 return content.split(/[.!?\n]+/).some(sentence=>/\b(?:posso|podemos|gostaria de|quero|ofereco|oferecemos|que tal|quer que eu)\b/.test(sentence)&&/\b(?:preparar|criar|desenvolver|mostrar|enviar|apresentar|fazer|ofereco|oferecemos)\b/.test(sentence)&&/\bprevia\b/.test(sentence)&&/\b(?:gratuita|gratis|sem custo)\b/.test(sentence)&&/\b(?:voce|voces|sua|seu|te|empresa|negocio)\b/.test(sentence)&&!/\b(?:nao posso|nao podemos|nao ofereco|nao quero)\b/.test(sentence));
}
export function ensurePreviewOffer(value){
 const message=stripPortfolioLink(value);
 if(hasPreviewOffer(message))return message;
 return [message,"Posso preparar uma prévia gratuita de um site para sua empresa, sem compromisso?"].filter(Boolean).join("\n\n");
}

export function stripPortfolioLink(value){
 return String(value||"").replace(/(?:Alguns exemplos do meu trabalho|Aqui estão algumas prévias do que desenvolvo|Se quiser conhecer meu estilo de trabalho)\s*:\s*(?:https?:\/\/)?(?:www\.)?saulopavanello\.com\.br(?:\/[^\s]*)?/gi,"").replace(/(?:https?:\/\/)?(?:www\.)?saulopavanello\.com\.br(?:\/[^\s]*)?/gi,"").replace(/(?:^|\n)[ \t]*[^\n]*\b(?:portf[oó]lio|exemplos do meu trabalho|exemplos de trabalhos)\s*:[ \t]*(?=\n|$)/gi,"").trim();
}
