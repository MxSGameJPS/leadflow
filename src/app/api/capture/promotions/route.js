import {NextResponse} from "next/server";
import {listPromotions,savePromotion} from "../../../../services/capture/promotionStore.js";
export const runtime="nodejs";
export const dynamic="force-dynamic";
const unavailable=()=>NextResponse.json({error:"Disponível somente no ambiente local."},{status:403});
export async function GET(){
 if(process.env.NODE_ENV==="production")return unavailable();
 try{return NextResponse.json({promotions:listPromotions()})}catch(error){return NextResponse.json({error:error.message},{status:500})}
}
export async function POST(request){
 if(process.env.NODE_ENV==="production")return unavailable();
 try{
  const origin=request.headers.get("origin");
  if(origin&&origin!==new URL(request.url).origin)return unavailable();
  if(!request.headers.get("content-type")?.toLowerCase().startsWith("application/json"))return NextResponse.json({error:"Formato inválido."},{status:415});
  const input=await request.json();
  const promotion=savePromotion(input);
  return NextResponse.json({promotion,promotions:listPromotions()});
 }catch(error){return NextResponse.json({error:error.message},{status:400})}
}
