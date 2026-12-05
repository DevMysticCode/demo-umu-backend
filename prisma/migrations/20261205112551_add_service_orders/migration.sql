-- CreateTable
CREATE TABLE "ServiceOrder" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "passportId" TEXT NOT NULL,
    "section" TEXT NOT NULL,
    "items" JSONB NOT NULL,
    "totalAmountPence" INTEGER NOT NULL,
    "quoteOnly" BOOLEAN NOT NULL DEFAULT false,
    "propertyAddress" TEXT NOT NULL,
    "postcode" TEXT NOT NULL,
    "purpose" TEXT NOT NULL,
    "accessPreferences" TEXT,
    "specialIssueDescription" TEXT,
    "contactName" TEXT NOT NULL,
    "contactEmail" TEXT NOT NULL,
    "contactPhone" TEXT,
    "consentAt" TIMESTAMP(3) NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending_payment',
    "stripePaymentIntentId" TEXT,
    "reference" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "paidAt" TIMESTAMP(3),

    CONSTRAINT "ServiceOrder_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ServiceOrder_stripePaymentIntentId_key" ON "ServiceOrder"("stripePaymentIntentId");

-- CreateIndex
CREATE UNIQUE INDEX "ServiceOrder_reference_key" ON "ServiceOrder"("reference");

-- CreateIndex
CREATE INDEX "ServiceOrder_userId_passportId_idx" ON "ServiceOrder"("userId", "passportId");

-- CreateIndex
CREATE INDEX "ServiceOrder_status_idx" ON "ServiceOrder"("status");

-- AddForeignKey
ALTER TABLE "ServiceOrder" ADD CONSTRAINT "ServiceOrder_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ServiceOrder" ADD CONSTRAINT "ServiceOrder_passportId_fkey" FOREIGN KEY ("passportId") REFERENCES "Passport"("id") ON DELETE CASCADE ON UPDATE CASCADE;
