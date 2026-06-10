-- AlterTable
ALTER TABLE "Resume" ADD COLUMN     "parsedAt" TIMESTAMP(3),
ADD COLUMN     "processingError" TEXT,
ADD COLUMN     "resumeScore" INTEGER,
ADD COLUMN     "uploadedFrom" TEXT DEFAULT 'WEB';
