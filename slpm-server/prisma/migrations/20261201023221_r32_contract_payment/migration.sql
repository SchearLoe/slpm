-- AlterTable
ALTER TABLE "Department" ADD COLUMN     "costRate" DOUBLE PRECISION;

-- AlterTable
ALTER TABLE "Workspace" ADD COLUMN     "contractAmount" DOUBLE PRECISION;

-- CreateTable
CREATE TABLE "PaymentNode" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "name" VARCHAR(60) NOT NULL,
    "amount" DOUBLE PRECISION NOT NULL,
    "dueDate" TIMESTAMP(3),
    "paidAt" TIMESTAMP(3),
    "note" TEXT NOT NULL DEFAULT '',
    "order" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PaymentNode_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PaymentNode_workspaceId_idx" ON "PaymentNode"("workspaceId");

-- AddForeignKey
ALTER TABLE "PaymentNode" ADD CONSTRAINT "PaymentNode_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
