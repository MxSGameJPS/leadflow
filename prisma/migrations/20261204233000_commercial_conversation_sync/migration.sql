ALTER TABLE "CommercialWhatsAppEvent" ADD COLUMN "source" TEXT NOT NULL DEFAULT 'webhook';
CREATE TABLE "CommercialConversationSync" (
 "accountId" TEXT NOT NULL, "connectionId" TEXT NOT NULL, "scope" TEXT NOT NULL,
 "cursorAt" DATETIME, "lastAttemptAt" DATETIME, "lastCompletedAt" DATETIME,
 "resultJson" TEXT NOT NULL DEFAULT '{}',
 PRIMARY KEY ("accountId","connectionId","scope")
);
CREATE TABLE "CommercialConversationVerification" (
 "accountId" TEXT NOT NULL, "connectionId" TEXT NOT NULL, "chatId" TEXT NOT NULL,
 "verifiedAt" DATETIME NOT NULL,
 PRIMARY KEY ("accountId","connectionId","chatId")
);
