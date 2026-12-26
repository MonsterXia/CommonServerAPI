-- The original 0004 cannot copy populated rows. Move verified rows to durable
-- staging in the same D1 database. 0008 restores them without exposing tokens.
CREATE TABLE IF NOT EXISTS "_CommonServerAPI_0004_staged" (
    "id" INTEGER PRIMARY KEY NOT NULL,
    "phone" TEXT NOT NULL UNIQUE CHECK (length("phone") = 11 AND "phone" GLOB '1[0-9]*' AND "phone" NOT GLOB '*[^0-9]*'),
    "userId" INTEGER NOT NULL UNIQUE,
    "token" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL,
    "updatedAt" DATETIME NOT NULL
);

-- A missing/mismatched mapping aborts this entire INSERT before any rows move.
INSERT INTO "_CommonServerAPI_0004_staged" (id,phone,userId,token,createdAt,updatedAt)
SELECT a.id, p.phone, a.userId, a.token, a.createdAt, a.updatedAt
FROM "HypergryphAccount" a
LEFT JOIN "_CommonServerAPI_0004_phones" p ON p.id=a.id AND p.userId=a.userId
-- A retry after interruption may already have this exact durable copy.
WHERE NOT EXISTS (
    SELECT 1 FROM "_CommonServerAPI_0004_staged" s
    WHERE s.id=a.id AND s.userId=a.userId AND s.phone=p.phone
      AND s.token=a.token AND s.createdAt=a.createdAt AND s.updatedAt=a.updatedAt
);

-- Only move a row if the durable copy contains every original field.
DELETE FROM "HypergryphAccount"
WHERE EXISTS (
    SELECT 1 FROM "_CommonServerAPI_0004_staged" s
    WHERE s.id="HypergryphAccount".id AND s.userId="HypergryphAccount".userId
      AND s.token="HypergryphAccount".token
      AND s.createdAt="HypergryphAccount".createdAt AND s.updatedAt="HypergryphAccount".updatedAt
);
