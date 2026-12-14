CREATE TABLE "CommercialWhatsAppEvent" (
 "id" TEXT NOT NULL PRIMARY KEY, "accountId" TEXT NOT NULL, "connectionId" TEXT NOT NULL,
 "event" TEXT NOT NULL, "chatId" TEXT NOT NULL DEFAULT '', "leadId" TEXT,
 "messageId" TEXT NOT NULL DEFAULT '', "direction" TEXT NOT NULL DEFAULT '',
 "body" TEXT NOT NULL DEFAULT '', "detail" TEXT NOT NULL DEFAULT '',
 "occurredAt" DATETIME NOT NULL, "receivedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "CommercialWhatsAppEvent_accountId_leadId_occurredAt_idx" ON "CommercialWhatsAppEvent"("accountId","leadId","occurredAt");
CREATE INDEX "CommercialWhatsAppEvent_accountId_chatId_direction_occurredAt_idx" ON "CommercialWhatsAppEvent"("accountId","chatId","direction","occurredAt");
CREATE INDEX "CommercialWhatsAppEvent_accountId_connectionId_event_occurredAt_idx" ON "CommercialWhatsAppEvent"("accountId","connectionId","event","occurredAt");
CREATE INDEX "CommercialWhatsAppEvent_accountId_messageId_idx" ON "CommercialWhatsAppEvent"("accountId","messageId");
