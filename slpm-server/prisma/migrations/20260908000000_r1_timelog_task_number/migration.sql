-- R1：工时记录 + 任务业务编号 + 工时锁
-- 1) TimeLog 表（工时上报/月度审批）
-- 2) Task.number（工作区内自增业务编号，回填存量任务）+ Task.timeLocked（完成自动锁）
-- 3) Workspace.taskSeq（发号器）

-- CreateTable
CREATE TABLE "TimeLog" (
    "id" TEXT NOT NULL,
    "taskId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "date" VARCHAR(10) NOT NULL,
    "hours" DOUBLE PRECISION NOT NULL,
    "note" TEXT NOT NULL DEFAULT '',
    "approvedBy" TEXT,
    "approvedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TimeLog_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "TimeLog_taskId_idx" ON "TimeLog"("taskId");

-- CreateIndex
CREATE INDEX "TimeLog_workspaceId_userId_date_idx" ON "TimeLog"("workspaceId", "userId", "date");

-- CreateIndex
CREATE INDEX "TimeLog_date_idx" ON "TimeLog"("date");

-- AddForeignKey
ALTER TABLE "TimeLog" ADD CONSTRAINT "TimeLog_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "Task"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TimeLog" ADD CONSTRAINT "TimeLog_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TimeLog" ADD CONSTRAINT "TimeLog_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TimeLog" ADD CONSTRAINT "TimeLog_approvedBy_fkey" FOREIGN KEY ("approvedBy") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- R1.3：任务编号列（先可空，回填后收紧为 NOT NULL）
ALTER TABLE "Task" ADD COLUMN "number" INTEGER;
ALTER TABLE "Task" ADD COLUMN "timeLocked" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Workspace" ADD COLUMN "taskSeq" INTEGER NOT NULL DEFAULT 0;

-- 按工作区内创建顺序回填业务编号（同秒创建时按 id 稳定排序）
UPDATE "Task" t
SET "number" = sub.rn
FROM (
    SELECT "id", ROW_NUMBER() OVER (PARTITION BY "workspaceId" ORDER BY "createdAt", "id") AS rn
    FROM "Task"
) sub
WHERE sub."id" = t."id";

-- 工作区发号器推进到当前最大编号，保证新任务编号不与存量冲突
UPDATE "Workspace" w
SET "taskSeq" = COALESCE((SELECT MAX("number") FROM "Task" t WHERE t."workspaceId" = w."id"), 0);

ALTER TABLE "Task" ALTER COLUMN "number" SET NOT NULL;

-- CreateIndex
CREATE UNIQUE INDEX "Task_workspaceId_number_key" ON "Task"("workspaceId", "number");
