/*
  Warnings:

  - You are about to drop the column `paidAt` on the `ServiceOrder` table. All the data in the column will be lost.
  - You are about to drop the column `quoteOnly` on the `ServiceOrder` table. All the data in the column will be lost.
  - You are about to drop the column `stripePaymentIntentId` on the `ServiceOrder` table. All the data in the column will be lost.
  - You are about to drop the column `totalAmountPence` on the `ServiceOrder` table. All the data in the column will be lost.

*/
-- DropIndex
DROP INDEX "ServiceOrder_stripePaymentIntentId_key";

-- AlterTable
ALTER TABLE "ServiceOrder" DROP COLUMN "paidAt",
DROP COLUMN "quoteOnly",
DROP COLUMN "stripePaymentIntentId",
DROP COLUMN "totalAmountPence",
ALTER COLUMN "status" SET DEFAULT 'submitted';
