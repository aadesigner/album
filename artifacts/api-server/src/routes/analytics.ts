import { Router, type IRouter } from "express";
import { db } from "@workspace/db-tsconfig";
import { siteAnalyticsTable } from "@workspace/db-tsconfig";
import { sql } from "drizzle-orm";
import { requireAdmin } from "../lib/auth";
import { getClientIp } from "../lib/clientIp";
import { isAdminStatsRange, resolveStatsRange } from "../lib/adminStatsCache";

const router: IRouter = Router();

// POST /analytics/track — lightweight event recorder (no auth required)
router.post("/analytics/track", async (req, res): Promise<void> => {
  const { event = "page_view", path = "/" } = req.body || {};
  const cleanPath = String(path).slice(0, 255);
  const cleanEvent = String(event).slice(0, 64);

  // Admin SPA traffic is noise for marketing analytics — ack without writing.
  if (cleanPath === "/heyadmin" || cleanPath.startsWith("/heyadmin/")) {
    res.status(204).end();
    return;
  }

  const ip = getClientIp(req) || "unknown";
  const country = (req.headers["cf-ipcountry"] as string)?.toUpperCase() || null;

  // Fire-and-forget — don't block the response
  db.insert(siteAnalyticsTable)
    .values({ ip, path: cleanPath, event: cleanEvent, country })
    .catch(() => {});

  res.status(204).end();
});

// GET /admin/analytics/chart — 30-day chart data (admin only)
// Called from Dashboard
router.get("/admin/analytics/chart", requireAdmin, async (_req, res): Promise<void> => {
  try {
    const rows = await db.execute(sql`
      SELECT
        date_trunc('day', created_at AT TIME ZONE 'UTC')::date::text AS date,
        count(*) FILTER (WHERE event = 'page_view') AS page_views,
        count(DISTINCT ip) FILTER (WHERE event = 'page_view') AS visitors,
        count(*) FILTER (WHERE event = 'wp_click') AS wp_clicks,
        count(*) FILTER (WHERE event = 'pdf_gen') AS pdf_gens
      FROM site_analytics
      WHERE created_at >= now() - interval '29 days'
      GROUP BY date
      ORDER BY date ASC
    `);
    res.json(rows.rows);
  } catch (err) {
    res.status(500).json({ error: "Failed to fetch analytics" });
  }
});

// GET /admin/acquisition?range=month — signup channels, campaigns, cohort orders.
router.get("/admin/acquisition", requireAdmin, async (req, res): Promise<void> => {
  const range = isAdminStatsRange(req.query.range) ? req.query.range : "month";
  const bounds = resolveStatsRange(range);
  try {
    const [totals, channels, campaigns, recent] = await Promise.all([
      db.execute(sql`
        SELECT
          count(*)::int AS signups,
          count(*) FILTER (WHERE acquisition_source IS NOT NULL AND acquisition_source <> 'Unknown')::int AS attributed,
          count(*) FILTER (WHERE acquisition_source IS NULL OR acquisition_source = 'Unknown')::int AS unknown,
          count(*) FILTER (WHERE EXISTS (SELECT 1 FROM orders o WHERE o.user_id = users.id))::int AS ordered
        FROM users
        WHERE created_at >= ${bounds.start} AND created_at < ${bounds.end}
          AND is_hidden = false
      `),
      db.execute(sql`
        SELECT
          coalesce(nullif(acquisition_source, ''), 'Unknown') AS source,
          count(*)::int AS signups,
          count(*) FILTER (WHERE EXISTS (SELECT 1 FROM orders o WHERE o.user_id = users.id))::int AS ordered,
          coalesce(sum((
            SELECT coalesce(sum(coalesce(nullif(o.price_lek, 0), p.total_price_lek, 0)), 0)
            FROM orders o
            LEFT JOIN projects p ON p.id = o.project_id
            WHERE o.user_id = users.id
          )), 0)::int AS revenue
        FROM users
        WHERE created_at >= ${bounds.start} AND created_at < ${bounds.end}
          AND is_hidden = false
        GROUP BY 1
        ORDER BY signups DESC, source ASC
      `),
      db.execute(sql`
        SELECT
          coalesce(nullif(acquisition_campaign, ''), '—') AS campaign,
          coalesce(nullif(acquisition_source, ''), 'Unknown') AS source,
          count(*)::int AS signups,
          count(*) FILTER (WHERE EXISTS (SELECT 1 FROM orders o WHERE o.user_id = users.id))::int AS ordered
        FROM users
        WHERE created_at >= ${bounds.start} AND created_at < ${bounds.end}
          AND is_hidden = false
          AND acquisition_campaign IS NOT NULL AND acquisition_campaign <> ''
        GROUP BY 1, 2
        ORDER BY signups DESC
        LIMIT 20
      `),
      db.execute(sql`
        SELECT
          id, name, phone,
          coalesce(nullif(acquisition_source, ''), 'Unknown') AS source,
          acquisition_campaign AS campaign,
          acquisition_detail AS detail,
          created_at AS "createdAt"
        FROM users
        WHERE created_at >= ${bounds.start} AND created_at < ${bounds.end}
          AND is_hidden = false
        ORDER BY created_at DESC
        LIMIT 25
      `),
    ]);

    const t = (totals.rows[0] || {}) as Record<string, number>;
    const channelRows = (channels.rows as Array<Record<string, unknown>>).map((row) => {
      const signups = Number(row.signups || 0);
      const ordered = Number(row.ordered || 0);
      return {
        source: String(row.source || "Unknown"),
        signups,
        ordered,
        revenue: Number(row.revenue || 0),
        conversion: signups ? Math.round((ordered / signups) * 1000) / 10 : 0,
      };
    });
    const revenue = channelRows.reduce((sum, row) => sum + row.revenue, 0);

    res.json({
      range,
      label: bounds.label,
      totals: {
        signups: Number(t.signups || 0),
        attributed: Number(t.attributed || 0),
        unknown: Number(t.unknown || 0),
        ordered: Number(t.ordered || 0),
        revenue,
      },
      channels: channelRows,
      campaigns: campaigns.rows,
      recent: recent.rows,
    });
  } catch (err) {
    req.log?.error?.({ err }, "Failed to fetch acquisition");
    res.status(500).json({ error: "Failed to fetch acquisition" });
  }
});

export default router;
