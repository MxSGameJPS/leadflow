import {getLead} from "../../repositories/leadRepository.js";
import {getLeadWorkspace} from "../workspaces/leadWorkspaceStore.js";
import {generateCommercialApproach} from "../ai/commercialPipeline.js";
import {recordCommercialExecution} from "../ai/commercialAudit.js";
export async function prepareAutonomousCaptureMessage(item){
 if(!String(item.approachVariant||"").startsWith("auto_"))return item.messageText;
 const variant=String(item.approachVariant).slice(5);
 if(variant==="black_friday")return item.messageText;
 const lead=await getLead(item.leadId);
 if(!lead)throw Error("Lead não encontrado.");
 let result;
 try{result=await generateCommercialApproach({lead,workspace:await getLeadWorkspace(lead.id),variant})}catch(error){if(error.name==="CommercialReviewError")await recordCommercialExecution(lead.id,"first_contact",error.result);throw error;}
 await recordCommercialExecution(lead.id,"first_contact",result);
 console.log("[captação IA] Especialistas:",JSON.stringify(result.audit));
 return result.message;
}
