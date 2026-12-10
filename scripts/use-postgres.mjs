// Switch Prisma between the local SQLite file and a hosted Postgres.
//
//   node scripts/use-postgres.mjs postgres   -> schema targets postgresql
//   node scripts/use-postgres.mjs sqlite     -> schema targets the local file
//
// After "postgres": put the connection string in DATABASE_URL, then run
//   npx prisma db push
// to create the tables. The app code does not change.

import { readFileSync, writeFileSync } from "node:fs";

const mode = (process.argv[2] || "").toLowerCase();
const path = "prisma/schema.prisma";
const src = readFileSync(path, "utf8");

if (mode !== "postgres" && mode !== "sqlite") {
  console.error("usage: node scripts/use-postgres.mjs postgres|sqlite");
  process.exit(1);
}

const target = mode === "postgres" ? "postgresql" : "sqlite";
if (!/provider\s*=\s*"(sqlite|postgresql)"/.test(src)) {
  console.error("could not find the datasource provider line in prisma/schema.prisma");
  process.exit(1);
}

const next = src.replace(
  /provider\s*=\s*"(sqlite|postgresql)"/,
  `provider = "${target}"`
);
writeFileSync(path, next);

console.log(`prisma/schema.prisma now targets ${target}`);
if (target === "postgresql") {
  console.log("Next: set DATABASE_URL to your Postgres connection string.");
  console.log("Then: npx prisma generate && npx prisma db push");
} else {
  console.log("Next: set DATABASE_URL to file:./db/custom.db, then npx prisma db push");
}
