-- AlterTable
ALTER TABLE "Property" ADD COLUMN     "tenureSource" TEXT,
ADD COLUMN     "tenureResolvedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "PassportSection" ADD COLUMN     "skipped" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "QuestionAnswer" ADD COLUMN     "prefillSource" TEXT,
ADD COLUMN     "prefillSourceDate" TIMESTAMP(3),
ADD COLUMN     "locked" BOOLEAN NOT NULL DEFAULT false;
