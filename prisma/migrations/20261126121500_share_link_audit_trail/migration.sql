-- AlterTable
ALTER TABLE "SharedPassportLink" ADD COLUMN     "recipientEmail" TEXT,
ADD COLUMN     "revokedAt" TIMESTAMP(3);
