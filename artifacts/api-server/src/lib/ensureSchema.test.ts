import { describe, expect, it } from "vitest";
import { isAdditiveSchemaStatement } from "./ensureSchema";

describe("isAdditiveSchemaStatement", () => {
  it("allows new tables, columns and indexes", () => {
    expect(isAdditiveSchemaStatement('CREATE TABLE "a" (\n\t"id" serial PRIMARY KEY NOT NULL\n);')).toBe(true);
    expect(isAdditiveSchemaStatement('ALTER TABLE "users" ADD COLUMN "x" boolean DEFAULT false NOT NULL;')).toBe(true);
    expect(isAdditiveSchemaStatement('CREATE INDEX "i" ON "a" USING btree ("id");')).toBe(true);
    expect(isAdditiveSchemaStatement('ALTER TABLE "a" ADD CONSTRAINT "f" FOREIGN KEY ("b") REFERENCES "public"."b"("id") ON DELETE cascade ON UPDATE no action;')).toBe(true);
  });

  it("blocks anything that removes or rewrites data", () => {
    expect(isAdditiveSchemaStatement('DROP TABLE "a" CASCADE;')).toBe(false);
    expect(isAdditiveSchemaStatement('ALTER TABLE "a" DROP COLUMN "b";')).toBe(false);
    expect(isAdditiveSchemaStatement('TRUNCATE TABLE "a";')).toBe(false);
    expect(isAdditiveSchemaStatement('ALTER TABLE "a" ALTER COLUMN "b" SET DATA TYPE integer;')).toBe(false);
    expect(isAdditiveSchemaStatement('ALTER TABLE "a" RENAME COLUMN "b" TO "c";')).toBe(false);
  });
});
