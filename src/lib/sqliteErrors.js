export function isSqliteBusy(error){
 return ["P1008","P2024","P2034"].includes(error?.code)||/SQLITE_BUSY|database is locked|Operations timed out after/i.test(String(error?.message||""));
}
