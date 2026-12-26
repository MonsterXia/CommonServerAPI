-- Only for databases at 0002 or 0003. Stop account writes throughout the upgrade.
-- Populate from verified Hypergryph records, never assume User.phone matches.
CREATE TABLE IF NOT EXISTS "_CommonServerAPI_0004_phones" (
    "id" INTEGER PRIMARY KEY NOT NULL,
    "userId" INTEGER NOT NULL UNIQUE,
    "phone" TEXT NOT NULL UNIQUE CHECK (length("phone") = 11 AND "phone" GLOB '1[0-9]*' AND "phone" NOT GLOB '*[^0-9]*')
);
