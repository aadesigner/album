import { customType, integer, pgTable, text, timestamp } from "drizzle-orm/pg-core";

const bytea = customType<{ data: Buffer; driverData: Buffer }>({
  dataType() {
    return "bytea";
  },
});

/** Second copy of admin artwork, restored to disk if the volume loses it. */
export const adminUploadBackupsTable = pgTable("admin_upload_backups", {
  filename: text("filename").primaryKey(),
  data: bytea("data").notNull(),
  size: integer("size").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});
