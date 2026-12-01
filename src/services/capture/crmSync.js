import {getLead,listLeads,moveStage} from "../../repositories/leadRepository.js";
import {captureStage} from "./crmStatus.js";
export async function syncCaptureStageSafely(leadId,status){
 try{const lead=await getLead(leadId);if(!lead)return;const stage=captureStage(lead.stage,status);if(stage!==lead.stage)await moveStage(leadId,stage)}
 catch(error){console.error("[captação] Etapa CRM não sincronizada:",leadId,error.message)}
}
export async function syncExistingCaptureStages(db,sessionId){
 const records=await db.captureApproval.findMany({where:{sessionId},select:{leadId:true,status:true}});
 const byLead=new Map(records.map(record=>[record.leadId,record.status]));
 const leads=await listLeads();
 for(const lead of leads){const status=byLead.get(lead.id);if(captureStage(lead.stage,status)!==lead.stage)await syncCaptureStageSafely(lead.id,status)}
}
