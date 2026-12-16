-- AlterTable
ALTER TABLE "QuestionTemplate" ADD COLUMN     "dependsOn" JSONB;

-- AlterTable
ALTER TABLE "PassportQuestion" ADD COLUMN     "skipped" BOOLEAN NOT NULL DEFAULT false;
