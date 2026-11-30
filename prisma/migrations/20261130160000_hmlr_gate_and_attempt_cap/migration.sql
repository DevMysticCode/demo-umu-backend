-- AlterEnum
ALTER TYPE "OwnershipVerificationStatus" ADD VALUE 'ATTEMPTS_EXHAUSTED';

-- AlterTable
ALTER TABLE "OwnershipVerification" ADD COLUMN     "landRegistryCallCount" INTEGER NOT NULL DEFAULT 0;
