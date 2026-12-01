import {commercialAccountId} from "../../../services/whatsapp/accountIdentity.js";
import {getRecoveryQueue} from "../../../services/recovery/queue.js";
import RecoveryCentral from "../../../components/RecoveryCentral/RecoveryCentral.jsx";
export const dynamic="force-dynamic";
export default async function Page(){return <RecoveryCentral data={await getRecoveryQueue(commercialAccountId())}/>;}
