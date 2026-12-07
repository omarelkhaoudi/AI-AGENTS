-- The books of the company that lived in data/*.json, kept in the database
-- instead, one row per book: its whole state as JSONB, written in one
-- statement, so it is in the nightly dump and its restore test. Additive only:
-- no existing table is touched. importedFrom names the JSON file a book was
-- copied from at its first start, which stays where it was.

CREATE TABLE "cockpit_books" (
    "name" TEXT NOT NULL,
    "state" JSONB NOT NULL,
    "importedFrom" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT (NOW() AT TIME ZONE 'UTC'),
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT (NOW() AT TIME ZONE 'UTC'),

    CONSTRAINT "cockpit_books_pkey" PRIMARY KEY ("name")
);
