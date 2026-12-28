import { and, gt, inArray, sql } from "drizzle-orm";
import { db, appSettingsHistoryTable, appSettingsTable } from "@workspace/db-tsconfig";

const KEEP_PER_KEY = 50;
/** Autosave bursts share one history entry, so older versions are not pushed out. */
const HISTORY_GAP_MS = 5 * 60 * 1000;

/** Save admin settings all at once and keep the replaced values. */
export async function saveAdminSettings(entries: Array<{ key: string; value: string }>): Promise<void> {
  if (!entries.length) return;
  const byKey = new Map(entries.map((e) => [e.key, e.value]));
  const keys = [...byKey.keys()].sort();

  await db.transaction(async (tx) => {
    const now = new Date();
    const current = await tx
      .select({ key: appSettingsTable.key, value: appSettingsTable.value })
      .from(appSettingsTable)
      .where(inArray(appSettingsTable.key, keys))
      .orderBy(appSettingsTable.key)
      .for("update");
    const previous = new Map(current.map((r) => [r.key, r.value]));
    const changed = keys.filter((k) => previous.get(k) !== byKey.get(k));
    if (!changed.length) return;

    const replaced = changed.filter((k) => previous.has(k));
    if (replaced.length) {
      const recent = await tx
        .select({ key: appSettingsHistoryTable.key })
        .from(appSettingsHistoryTable)
        .where(and(
          inArray(appSettingsHistoryTable.key, replaced),
          gt(appSettingsHistoryTable.replacedAt, new Date(now.getTime() - HISTORY_GAP_MS)),
        ));
      const skip = new Set(recent.map((r) => r.key));
      const toKeep = replaced.filter((k) => {
        if (!skip.has(k)) return true;
        // Always keep the old value when most of its content is being removed.
        const before = previous.get(k)!.length;
        return before > 200 && byKey.get(k)!.length < before / 2;
      });
      if (toKeep.length) {
        await tx.insert(appSettingsHistoryTable).values(
          toKeep.map((key) => ({ key, value: previous.get(key)!, replacedAt: now })),
        );
        await tx.execute(sql`
          DELETE FROM app_settings_history WHERE id IN (
            SELECT id FROM (
              SELECT id, row_number() OVER (PARTITION BY key ORDER BY id DESC) AS rn
              FROM app_settings_history
              WHERE ${inArray(appSettingsHistoryTable.key, toKeep)}
            ) ranked WHERE rn > ${KEEP_PER_KEY}
          )`);
      }
    }

    await tx
      .insert(appSettingsTable)
      .values(changed.map((key) => ({ key, value: byKey.get(key)!, updatedAt: now })))
      .onConflictDoUpdate({
        target: appSettingsTable.key,
        set: { value: sql`excluded.value`, updatedAt: now },
      });
  });
}
