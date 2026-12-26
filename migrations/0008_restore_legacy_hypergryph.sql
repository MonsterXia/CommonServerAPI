-- Empty on a fresh database or an installation already past 0004.
-- When upgrading from 0002 or 0003, see scripts/legacy-hypergryph before applying 0004.
CREATE TABLE IF NOT EXISTS "_CommonServerAPI_0004_staged" (
    "id" INTEGER PRIMARY KEY NOT NULL,
    "phone" TEXT NOT NULL UNIQUE CHECK (length("phone") = 11 AND "phone" GLOB '1[0-9]*' AND "phone" NOT GLOB '*[^0-9]*'),
    "userId" INTEGER NOT NULL UNIQUE,
    "token" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL,
    "updatedAt" DATETIME NOT NULL
);

-- Do not hide conflicts or orphaned rows. A failed migration must retain staging.
INSERT INTO "HypergryphAccount" (phone,userId,token,createdAt,updatedAt)
SELECT phone,userId,token,createdAt,updatedAt FROM "_CommonServerAPI_0004_staged";

DROP TABLE "_CommonServerAPI_0004_staged";
DROP TABLE IF EXISTS "_CommonServerAPI_0004_phones";
