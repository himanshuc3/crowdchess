-- The stream's title (display only) and when the session was first started.
ALTER TABLE "Session" ADD COLUMN "youtubeBroadcastTitle" TEXT;
ALTER TABLE "Session" ADD COLUMN "startedAt" TIMESTAMP(3);

-- Sessions that already left DRAFT: their first transition out of DRAFT is when they started.
UPDATE "Session" s
SET "startedAt" = t."createdAt"
FROM (
  SELECT "sessionId", MIN("createdAt") AS "createdAt"
  FROM "SessionTransition"
  WHERE "event" = 'START'
  GROUP BY "sessionId"
) t
WHERE s."id" = t."sessionId" AND s."startedAt" IS NULL;
