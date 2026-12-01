// One permanent commercial account per local LeadFlow installation.
export const COMMERCIAL_ACCOUNT_ID="leadflow-commercial-account";
export function commercialAccountId(){return COMMERCIAL_ACCOUNT_ID}
export function openwaConnectionId(){
 const id=process.env.OPENWA_SESSION_ID?.trim();
 if(!id||id===COMMERCIAL_ACCOUNT_ID)throw Error("Configure OPENWA_SESSION_ID com o ID da conexão OpenWA.");
 return id;
}
