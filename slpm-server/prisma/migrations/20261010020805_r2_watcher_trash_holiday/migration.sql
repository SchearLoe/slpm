-- AlterTable
ALTER TABLE "FileRecord" ADD COLUMN     "archivedAt" TIMESTAMP(3),
ADD COLUMN     "archivedBy" TEXT;

-- AlterTable
ALTER TABLE "KnowledgeArticle" ADD COLUMN     "archivedAt" TIMESTAMP(3),
ADD COLUMN     "archivedBy" TEXT;

-- AlterTable
ALTER TABLE "Task" ALTER COLUMN "number" DROP NOT NULL;

-- AlterTable
ALTER TABLE "UserSettings" ADD COLUMN     "notifyWatch" BOOLEAN NOT NULL DEFAULT true;

-- CreateTable
CREATE TABLE "Holiday" (
    "id" TEXT NOT NULL,
    "date" VARCHAR(10) NOT NULL,
    "name" TEXT NOT NULL DEFAULT '',
    "workspaceId" TEXT,
    "createdBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Holiday_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Holiday_date_idx" ON "Holiday"("date");

-- CreateIndex
CREATE INDEX "Holiday_workspaceId_idx" ON "Holiday"("workspaceId");

-- CreateIndex
CREATE INDEX "FileRecord_archivedAt_idx" ON "FileRecord"("archivedAt");

-- CreateIndex
CREATE INDEX "KnowledgeArticle_archivedAt_idx" ON "KnowledgeArticle"("archivedAt");

-- AddForeignKey
ALTER TABLE "Holiday" ADD CONSTRAINT "Holiday_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
