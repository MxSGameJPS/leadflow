export const YEAR_END_VARIANT="year_end_2026";
export const YEAR_END_VARIANTS=[YEAR_END_VARIANT,"auto_"+YEAR_END_VARIANT];
export const YEAR_END_OFFER="Landing page por R$ 350,00, sem mensalidade e com 30 dias de suporte. Promoção válida até 20/12/2026.";
export function yearEndWindow(now=new Date()){
 const time=now.getTime();
 return time>=Date.parse("2026-12-09T00:00:00-03:00")&&time<Date.parse("2026-12-21T00:00:00-03:00");
}
export function yearEndStatus(now=new Date()){
 return {active:yearEndWindow(now),scheduled:now.getTime()<Date.parse("2026-12-09T00:00:00-03:00"),price:350,startsAt:"2026-12-09",endsAt:"2026-12-20"};
}
export function canSendYearEndVariant(variant,now=new Date()){
 return !YEAR_END_VARIANTS.includes(variant)||yearEndWindow(now);
}
