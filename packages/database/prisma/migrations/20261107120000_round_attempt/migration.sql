-- A round may be asked again for the same ply, but only after Lichess refused its move.
ALTER TABLE "Round" ADD COLUMN "attempt" INTEGER NOT NULL DEFAULT 1;
DROP INDEX "Round_gameId_ply_key";
CREATE UNIQUE INDEX "Round_gameId_ply_attempt_key" ON "Round"("gameId", "ply", "attempt");
