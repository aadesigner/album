import { index, pgTable, serial, text, timestamp } from "drizzle-orm/pg-core";

/** Previous values of admin settings, kept so an accidental overwrite can be recovered. */
export const appSettingsHistoryTable = pgTable(
  "app_settings_history",
  {
    id: serial("id").primaryKey(),
    key: text("key").notNull(),
    value: text("value").notNull(),
    replacedAt: timestamp("replaced_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("app_settings_history_key_idx").on(t.key, t.replacedAt)],
);
