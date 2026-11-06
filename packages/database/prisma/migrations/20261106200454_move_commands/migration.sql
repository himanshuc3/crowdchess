-- CreateTable
CREATE TABLE "MoveCommand" (
    "id" TEXT NOT NULL,
    "roundId" TEXT NOT NULL,
    "gameId" TEXT NOT NULL,
    "uci" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "lastError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sentAt" TIMESTAMP(3),

    CONSTRAINT "MoveCommand_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "MoveCommand_roundId_key" ON "MoveCommand"("roundId");

-- CreateIndex
CREATE INDEX "MoveCommand_gameId_status_idx" ON "MoveCommand"("gameId", "status");

-- AddForeignKey
ALTER TABLE "MoveCommand" ADD CONSTRAINT "MoveCommand_roundId_fkey" FOREIGN KEY ("roundId") REFERENCES "Round"("id") ON DELETE CASCADE ON UPDATE CASCADE;

