-- AlterTable
ALTER TABLE "InterviewQuestion" ADD COLUMN     "difficultyUsed" "DifficultyLevel" NOT NULL DEFAULT 'ADVANCED',
ADD COLUMN     "isFollowUp" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "questionType" TEXT NOT NULL DEFAULT 'CONCEPTUAL',
ADD COLUMN     "rankingReason" TEXT,
ADD COLUMN     "rankingScore" DOUBLE PRECISION;
