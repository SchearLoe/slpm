-- AlterTable
ALTER TABLE "Workspace" ADD COLUMN     "budgetPersonDays" DOUBLE PRECISION,
ADD COLUMN     "clientName" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "contractNo" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "planEnd" TIMESTAMP(3),
ADD COLUMN     "planStart" TIMESTAMP(3),
ADD COLUMN     "preSales" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "projectManager" TEXT NOT NULL DEFAULT '';
