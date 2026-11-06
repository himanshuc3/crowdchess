-- DropForeignKey
ALTER TABLE "Vote" DROP CONSTRAINT "Vote_roundId_fkey";

-- DropForeignKey
ALTER TABLE "Vote" DROP CONSTRAINT "Vote_candidateId_fkey";

-- DropTable
DROP TABLE "Vote";

