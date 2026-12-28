import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { logger } from "./logger";

const ADDITIVE = [
  /^CREATE (?:TABLE|SCHEMA|SEQUENCE|TYPE|EXTENSION) /i,
  /^CREATE (?:UNIQUE )?INDEX /i,
  /^ALTER TABLE \S+ ADD (?:COLUMN|CONSTRAINT) /i,
  /^ALTER TABLE \S+ ALTER COLUMN \S+ SET DEFAULT /i,
  /^ALTER TYPE \S+ ADD VALUE /i,
];

/** Only statements that add to the schema. Nothing that drops or rewrites data. */
export function isAdditiveSchemaStatement(statement: string): boolean {
  const s = statement.trim();
  if (!ADDITIVE.some((re) => re.test(s))) return false;
  return !/\b(?:DROP|TRUNCATE|RENAME)\b/i.test(s.replace(/'[^']*'/g, "''"));
}

/** Sync the database schema on boot without ever removing existing data. */
export async function ensureSchema(): Promise<void> {
  if (!process.env.DATABASE_URL) {
    throw new Error("DATABASE_URL is required for schema push");
  }

  const candidates = [
    "/app/lib/db",
    path.resolve(process.cwd(), "../../lib/db"),
    path.resolve(process.cwd(), "lib/db"),
  ];
  const dbDir = candidates.find((dir) =>
    fs.existsSync(path.join(dir, "drizzle.config.ts")),
  );
  if (!dbDir) {
    throw new Error(`Could not find lib/db (tried: ${candidates.join(", ")})`);
  }

  logger.info({ dbDir }, "Syncing database schema (additive only)");
  const requireFromDb = createRequire(path.join(dbDir, "package.json"));
  const api = await import(pathToFileURL(requireFromDb.resolve("drizzle-kit/api")).href);
  const { db, pool } = await import("@workspace/db-tsconfig");
  const schema = await import("@workspace/db-tsconfig/schema");

  const plan: { hasDataLoss: boolean; statementsToExecute: string[] } = await api.pushSchema(schema, db);
  const skipped: string[] = [];
  let applied = 0;
  for (const statement of plan.statementsToExecute) {
    if (!isAdditiveSchemaStatement(statement)) {
      skipped.push(statement.trim());
      continue;
    }
    try {
      await pool.query(statement);
      applied += 1;
    } catch (err) {
      // A missing table would break the app; a skipped extra index or constraint would not.
      if (/^CREATE TABLE /i.test(statement.trim())) throw err;
      logger.error({ err, statement }, "Schema change could not be applied");
    }
  }
  if (skipped.length) {
    logger.warn({ skipped }, "Skipped schema changes that could alter existing data");
  }
  logger.info({ applied, skipped: skipped.length }, "Database schema sync complete");
}
