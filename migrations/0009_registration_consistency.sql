-- These unique columns must remain unique after normalization. On a collision,
-- fail the migration and reconcile account ownership before retrying.
UPDATE "User"
SET "email" = lower(trim("email", char(9,10,11,12,13,32)))
WHERE "email" IS NOT NULL AND "email" <> lower(trim("email", char(9,10,11,12,13,32)));

UPDATE "PostAdmin"
SET "email" = lower(trim("email", char(9,10,11,12,13,32)))
WHERE "email" <> lower(trim("email", char(9,10,11,12,13,32)));

CREATE TABLE "PostAdminRegistration" (
    "email" TEXT PRIMARY KEY NOT NULL,
    "passwordHash" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "expiresAt" INTEGER NOT NULL
);

CREATE INDEX "RegistrationChallenge_expiresAt_idx" ON "RegistrationChallenge"("expiresAt");
CREATE INDEX "PasswordResetChallenge_expiresAt_idx" ON "PasswordResetChallenge"("expiresAt");
CREATE INDEX "PostAdminRegistration_expiresAt_idx" ON "PostAdminRegistration"("expiresAt");
