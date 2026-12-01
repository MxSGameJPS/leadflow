import {commercialAccountId} from "../../../services/whatsapp/accountIdentity.js";
import { getRecoveryMetrics } from "../../../services/recovery/metrics.js";
import RecoveryMetrics from "../../../components/RecoveryMetrics/RecoveryMetrics.jsx";
export const dynamic="force-dynamic";
export default async function Page(){return <RecoveryMetrics data={await getRecoveryMetrics(commercialAccountId())}/>;}
