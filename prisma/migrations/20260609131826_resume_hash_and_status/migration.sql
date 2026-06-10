-- CreateEnum
CREATE TYPE "ResumeStatus" AS ENUM ('UPLOADING', 'ACTIVE', 'PROCESSING', 'ANALYZED', 'FAILED', 'DELETED');

-- AlterTable
ALTER TABLE "Resume" ADD COLUMN     "fileHash" TEXT,
ADD COLUMN     "status" "ResumeStatus" NOT NULL DEFAULT 'ACTIVE';
