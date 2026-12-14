// Libera a fila de captação presa depois do fim da janela Black Friday (novembro/2026).
// As mensagens aprovadas são genéricas (prévia gratuita, sem preço/Black Friday),
// então só troca a etiqueta da abordagem para o worker voltar a enviá-las.
// Uso: node scripts/liberar-fila-black-friday.mjs        (só mostra)
//      node scripts/liberar-fila-black-friday.mjs --aplicar
import {PrismaClient} from "@prisma/client";
const prisma=new PrismaClient();
const apply=process.argv.includes("--aplicar");
try{
 const items=await prisma.captureApproval.findMany({
  where:{status:"approved",approachVariant:{in:["black_friday","auto_black_friday"]}},
  select:{id:true,chatId:true,messageText:true}
 });
 const withOffer=items.filter(i=>/black\s*friday|R\$\s*\d/i.test(i.messageText||""));
 const safe=items.filter(i=>!withOffer.includes(i));
 console.log(`Aprovadas presas: ${items.length} | genéricas: ${safe.length} | citam Black Friday/preço: ${withOffer.length}`);
 withOffer.forEach(i=>console.log("  [revisar]",i.chatId,"-",(i.messageText||"").slice(0,90)));
 if(!apply){console.log("\nNada alterado. Rode com --aplicar para liberar as genéricas.");}
 else{
  const r=await prisma.captureApproval.updateMany({where:{id:{in:safe.map(i=>i.id)},status:"approved"},data:{approachVariant:"auto_oportunidade"}});
  if(withOffer.length)await prisma.captureApproval.updateMany({where:{id:{in:withOffer.map(i=>i.id)},status:"approved"},data:{status:"message_review"}});
  console.log(`[OK] ${r.count} liberadas para envio. ${withOffer.length} foram para revisão de mensagem.`);
 }
}finally{await prisma.$disconnect()}
