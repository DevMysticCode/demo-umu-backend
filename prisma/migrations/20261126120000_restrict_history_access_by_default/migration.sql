-- Only the column default changes, so no existing rows are touched —
-- collaborators added before this migration keep whatever historyAccess
-- value they already had.
-- AlterTable
ALTER TABLE "PassportCollaborator" ALTER COLUMN "historyAccess" SET DEFAULT false;
ALTER TABLE "PassportCollaboratorInvite" ALTER COLUMN "historyAccess" SET DEFAULT false;
