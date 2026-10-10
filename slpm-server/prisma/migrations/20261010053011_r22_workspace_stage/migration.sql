-- AlterTable
ALTER TABLE "Workspace" ADD COLUMN     "stage" TEXT NOT NULL DEFAULT '立项',
ADD COLUMN     "stageChangedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "stageChangedBy" TEXT;

-- AddForeignKey
ALTER TABLE "Workspace" ADD CONSTRAINT "Workspace_stageChangedBy_fkey" FOREIGN KEY ("stageChangedBy") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
