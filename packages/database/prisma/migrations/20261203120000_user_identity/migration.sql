-- Real streamer identity (Google account) and the Lichess account the streamer proved is theirs.
-- All nullable: users created by the development sign-in have neither.
ALTER TABLE "User" ADD COLUMN "googleSub" TEXT;
ALTER TABLE "User" ADD COLUMN "email" TEXT;
ALTER TABLE "User" ADD COLUMN "lichessUserId" TEXT;
ALTER TABLE "User" ADD COLUMN "lichessUsername" TEXT;
ALTER TABLE "User" ADD COLUMN "lichessVerifiedAt" TIMESTAMP(3);

CREATE UNIQUE INDEX "User_googleSub_key" ON "User"("googleSub");
CREATE INDEX "User_lichessUserId_idx" ON "User"("lichessUserId");
