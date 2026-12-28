import { Router, type IRouter } from "express";
import { db } from "@workspace/db-tsconfig";
import { saveAdminSettings } from "../lib/settingsStore";
import {
  usersTable,
  ordersTable,
  projectsTable,
  projectPagesTable,
  categoriesTable,
  subcategoriesTable,
  templatesTable,
  layoutsTable,
  bookSizesTable,
  appSettingsTable,
  siteAnalyticsTable,
} from "@workspace/db-tsconfig";
import { ipBlocklistTable } from "@workspace/db-tsconfig";
import { eq, count, sql, desc, ilike, and, or, ne, inArray, gte, lt } from "drizzle-orm";
import { requireAdmin, invalidateCachedUser, hashPassword } from "../lib/auth";
import { invalidatePendingBooksLimitCache } from "./projects";
import {
  invalidatePublicLayoutsCache,
  invalidatePublicSettingsCache,
} from "./settings";
import {
  SECURITY_SETTINGS_DEFAULTS,
  SECURITY_SETTINGS_KEY_MAP,
  invalidateSecuritySettingsCache,
  parseAllowedUploadMimeTypes,
  parseJsonArray,
  parseJsonObject,
  serializeAllowedUploadMimeTypes,
  JSON_SETTING_JS_KEYS,
  type SecuritySettings,
} from "../lib/securitySettings";
import { OFFER_BAR_KEY_MAP, normalizeOfferBarWrite, readOfferBarSettings } from "../lib/offerBarSettings";
import { CLARITY_KEY_MAP, normalizeClarityWrite, readClaritySettings } from "../lib/claritySettings";
import { readWebThemeSettings, normalizeWebThemeWrite } from "../lib/webThemeSettings";
import { parseEditorElements, EDITOR_ELEMENTS_MAX } from "../lib/editorElements";
import { invalidateIpBlocklistCache } from "../lib/ipBlocklist";
import { queueAndWaitProjectPdfGeneration, deleteProjectPdfFile } from "../lib/generateProjectPdf";
import { assertPrintAssetsAvailable } from "../lib/autoWiper";
import { logger } from "../lib/logger";
import { hasPersistentStorage, resolveDataRoot } from "../lib/dataDir";
import {
  collectUploadFilenamesFromPages,
  resolveAlbumUploadFiles,
  safeZipDownloadBasename,
  stripUploadSrcsFromContentJson,
  zipEntryName,
} from "../lib/albumUploadImages";
import { deleteAlbumUploadFiles } from "../lib/sharedUploads";
import { streamStoreZip } from "../lib/zipStoreStream";
import {
  ADMIN_STATS_TZ,
  STATS_TTL_MS,
  adminStatsCacheMeta,
  getOrComputeAdminPulse,
  getOrComputeAdminStats,
  invalidateAdminStatsCache,
  isAdminStatsRange,
  pctChange,
  previousStatsRange,
  resolveStatsRange,
  type AdminStatsRange,
} from "../lib/adminStatsCache";
import { attachAdminMarketingPageRoutes } from "./marketingPages";
import { isPageContentSettingKey } from "../lib/marketingPages";

const router: IRouter = Router();

/** Shared sticky notes for all admins (app_settings.admin_notes). */
type AdminStickyNote = { id: string; text: string; createdAt: string; updatedAt?: string };

function parseAdminNotes(raw: string | undefined): AdminStickyNote[] {
  try {
    const parsed = JSON.parse(raw || "[]");
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((n): n is AdminStickyNote =>
        !!n && typeof n === "object" && typeof (n as any).id === "string" && typeof (n as any).text === "string")
      .map((n) => ({
        id: String(n.id).slice(0, 64),
        text: String(n.text).slice(0, 2000),
        createdAt: typeof n.createdAt === "string" ? n.createdAt : new Date().toISOString(),
        ...(typeof n.updatedAt === "string" ? { updatedAt: n.updatedAt } : {}),
      }))
      .slice(0, 40);
  } catch {
    return [];
  }
}

/** Operator accounts (seeded super-admin) stay out of every member-facing admin surface. */
const notHiddenUser = eq(usersTable.isHidden, false);

/** Phone-only accounts store a NOT-NULL placeholder like `3556…@ph.local` — never treat as a real email. */
function isSyntheticPhoneEmail(email: string | null | undefined): boolean {
  return !!email && /@ph\.local$/i.test(email);
}

function phoneLocalEmail(phone: string): string {
  return `${phone.replace(/\D/g, "")}@ph.local`;
}

/** Hide synthetic emails from admin UI responses; keep phone as the public identifier. */
function publicAdminEmail(email: string | null | undefined): string | null {
  if (!email || isSyntheticPhoneEmail(email)) return null;
  return email;
}

async function findVisibleUser(userId: number) {
  const [user] = await db
    .select({ id: usersTable.id, isHidden: usersTable.isHidden })
    .from(usersTable)
    .where(and(eq(usersTable.id, userId), notHiddenUser))
    .limit(1);
  return user ?? null;
}

// Reads the security/limits fields out of the same key/value map the rest of
// /admin/settings already uses, so GET and PATCH share one source of truth.
function readSecuritySettings(map: Record<string, string>): SecuritySettings {
  const data: SecuritySettings = { ...SECURITY_SETTINGS_DEFAULTS };
  for (const key of Object.keys(SECURITY_SETTINGS_KEY_MAP) as (keyof SecuritySettings)[]) {
    const raw = map[SECURITY_SETTINGS_KEY_MAP[key]];
    if (raw === undefined || raw === "") continue;
    if (key === "allowedUploadMimeTypes") {
      data.allowedUploadMimeTypes = parseAllowedUploadMimeTypes(raw);
    } else {
      const n = parseInt(raw, 10);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      if (!isNaN(n) && n >= 0) (data as any)[key] = n;
    }
  }
  return data;
}

// GET /admin/stats?range=…&refresh=1
// ~90s in-memory TTL + in-flight coalesce; ?refresh=1 bypasses cache.
router.get("/admin/stats", requireAdmin, async (req, res): Promise<void> => {
  const rangeParam = (req.query.range as string) || "month";
  const range: AdminStatsRange = isAdminStatsRange(rangeParam) ? rangeParam : "month";
  const refresh =
    req.query.refresh === "1" ||
    req.query.refresh === "true" ||
    req.query.refresh === "yes";

  const { payload, hit } = await getOrComputeAdminStats(
    range,
    async () => {
      const now = new Date();
      const bounds = resolveStatsRange(range, now);
      const { start, end, grain, label: rangeLabel } = bounds;
      const prev = previousStatsRange(bounds);

      // Confirmed onward counts as earned; cancelled never does (status flip deducts automatically).
      const earnedStatuses = inArray(ordersTable.status, ["confirmed", "printing", "shipped", "delivered"]);
      const activeOrder = ne(ordersTable.status, "cancelled");
      const openStatuses = inArray(ordersTable.status, ["pending", "confirmed", "printing", "shipped"]);
      const orderAmountSql = sql<number>`coalesce(nullif(${ordersTable.priceLek}, 0), ${projectsTable.totalPriceLek}, 0)`;

      const inCreatedRange = and(
        gte(ordersTable.createdAt, start),
        lt(ordersTable.createdAt, end),
      );
      const inPrevCreatedRange = and(
        gte(ordersTable.createdAt, prev.start),
        lt(ordersTable.createdAt, prev.end),
      );
      const inEarnedRange = and(
        gte(ordersTable.updatedAt, start),
        lt(ordersTable.updatedAt, end),
      );
      const inUserRange = and(
        notHiddenUser,
        gte(usersTable.createdAt, start),
        lt(usersTable.createdAt, end),
      );
      const inPrevUserRange = and(
        notHiddenUser,
        gte(usersTable.createdAt, prev.start),
        lt(usersTable.createdAt, prev.end),
      );
      const inProjectRange = and(
        gte(projectsTable.createdAt, start),
        lt(projectsTable.createdAt, end),
      );

      const trunc = grain === "hour" ? "hour" : "day";
      // Bucket in shop-local time (not Railway UTC).
      const tz = ADMIN_STATS_TZ.replace(/'/g, "''");
      const bucketExpr = sql.raw(
        `date_trunc('${trunc}', created_at AT TIME ZONE '${tz}')`,
      );
      const orderBucketExpr = sql.raw(
        `date_trunc('${trunc}', o.created_at AT TIME ZONE '${tz}')`,
      );

      const [
        [usersCount],
        [ordersCount],
        [projectsCount],
        [ordersInRange],
        [revenueAll],
        [revenueRange],
        [earnedAll],
        [earnedRange],
        [usersInRange],
        [projectsInRange],
        trafficRange,
        trafficPrev,
        [wpClicksTotal],
        statusRows,
        livePipelineRows,
        recentOrders,
        recentUsers,
        chartRows,
        regRows,
        orderChartRows,
        [ordersPrev],
        [usersPrev],
        [draftsAll],
        [draftsPeriod],
        [buyersRange],
        [fulfillment],
        repeatRows,
        topSizeRows,
      ] = await Promise.all([
        db.select({ count: count() }).from(usersTable).where(notHiddenUser),
        db.select({ count: count() }).from(ordersTable)
          .innerJoin(usersTable, eq(ordersTable.userId, usersTable.id))
          .where(and(notHiddenUser, activeOrder)),
        db.select({ count: count() }).from(projectsTable)
          .innerJoin(usersTable, eq(projectsTable.userId, usersTable.id))
          .where(notHiddenUser),
        db.select({ count: count() }).from(ordersTable)
          .innerJoin(usersTable, eq(ordersTable.userId, usersTable.id))
          .where(and(notHiddenUser, activeOrder, inCreatedRange)),
        db.select({ total: sql<number>`coalesce(sum(${orderAmountSql}), 0)` })
          .from(ordersTable)
          .innerJoin(usersTable, eq(ordersTable.userId, usersTable.id))
          .leftJoin(projectsTable, eq(ordersTable.projectId, projectsTable.id))
          .where(and(notHiddenUser, activeOrder)),
        db.select({
          total: sql<number>`coalesce(sum(${orderAmountSql}), 0)`,
        })
          .from(ordersTable)
          .innerJoin(usersTable, eq(ordersTable.userId, usersTable.id))
          .leftJoin(projectsTable, eq(ordersTable.projectId, projectsTable.id))
          .where(and(notHiddenUser, activeOrder, inCreatedRange)),
        db.select({ total: sql<number>`coalesce(sum(${orderAmountSql}), 0)` })
          .from(ordersTable)
          .innerJoin(usersTable, eq(ordersTable.userId, usersTable.id))
          .leftJoin(projectsTable, eq(ordersTable.projectId, projectsTable.id))
          .where(and(notHiddenUser, earnedStatuses)),
        db.select({ total: sql<number>`coalesce(sum(${orderAmountSql}), 0)` })
          .from(ordersTable)
          .innerJoin(usersTable, eq(ordersTable.userId, usersTable.id))
          .leftJoin(projectsTable, eq(ordersTable.projectId, projectsTable.id))
          .where(and(notHiddenUser, earnedStatuses, inEarnedRange)),
        db.select({ count: count() }).from(usersTable).where(inUserRange),
        db.select({ count: count() }).from(projectsTable)
          .innerJoin(usersTable, eq(projectsTable.userId, usersTable.id))
          .where(and(notHiddenUser, inProjectRange)),
        db.execute(sql`
          SELECT
            count(distinct ip) FILTER (WHERE event = 'page_view') AS visitors,
            count(*) FILTER (WHERE event = 'page_view') AS page_views,
            count(*) FILTER (WHERE event = 'wp_click') AS wp_clicks
          FROM site_analytics
          WHERE created_at >= ${start} AND created_at < ${end}
        `),
        db.execute(sql`
          SELECT
            count(distinct ip) FILTER (WHERE event = 'page_view') AS visitors,
            count(*) FILTER (WHERE event = 'wp_click') AS wp_clicks
          FROM site_analytics
          WHERE created_at >= ${prev.start} AND created_at < ${prev.end}
        `),
        db.select({ count: count() }).from(siteAnalyticsTable).where(sql`${siteAnalyticsTable.event} = 'wp_click'`),
        db
          .select({
            status: ordersTable.status,
            count: count(),
            revenue: sql<number>`coalesce(sum(${orderAmountSql}), 0)`,
          })
          .from(ordersTable)
          .innerJoin(usersTable, eq(ordersTable.userId, usersTable.id))
          .leftJoin(projectsTable, eq(ordersTable.projectId, projectsTable.id))
          .where(and(notHiddenUser, inCreatedRange))
          .groupBy(ordersTable.status),
        db
          .select({
            status: ordersTable.status,
            count: count(),
            revenue: sql<number>`coalesce(sum(${orderAmountSql}), 0)`,
          })
          .from(ordersTable)
          .innerJoin(usersTable, eq(ordersTable.userId, usersTable.id))
          .leftJoin(projectsTable, eq(ordersTable.projectId, projectsTable.id))
          .where(and(notHiddenUser, openStatuses))
          .groupBy(ordersTable.status),
        db
          .select({
            id: ordersTable.id,
            userId: ordersTable.userId,
            projectId: ordersTable.projectId,
            status: ordersTable.status,
            priceLek: sql<number>`${orderAmountSql}`.as("price_lek"),
            notes: ordersTable.notes,
            createdAt: ordersTable.createdAt,
            userName: usersTable.name,
            userPhone: sql<string>`${usersTable.phone}`,
            projectTitle: projectsTable.title,
          })
          .from(ordersTable)
          .innerJoin(usersTable, eq(ordersTable.userId, usersTable.id))
          .leftJoin(projectsTable, eq(ordersTable.projectId, projectsTable.id))
          .where(and(notHiddenUser, inCreatedRange))
          .orderBy(desc(ordersTable.createdAt))
          .limit(8),
        db
          .select({
            id: usersTable.id,
            name: usersTable.name,
            phone: usersTable.phone,
            email: usersTable.email,
            createdAt: usersTable.createdAt,
          })
          .from(usersTable)
          .where(inUserRange)
          .orderBy(desc(usersTable.createdAt))
          .limit(6),
        db.execute(sql`
          SELECT
            ${bucketExpr} AS bucket,
            ${bucketExpr}::text AS date,
            count(distinct ip) FILTER (WHERE event = 'page_view') AS visitors,
            count(*) FILTER (WHERE event = 'wp_click') AS wp_clicks
          FROM site_analytics
          WHERE created_at >= ${start} AND created_at < ${end}
          GROUP BY bucket
          ORDER BY bucket ASC
        `),
        db.execute(sql`
          SELECT
            ${bucketExpr} AS bucket,
            ${bucketExpr}::text AS date,
            count(*) AS registrations
          FROM users
          WHERE created_at >= ${start} AND created_at < ${end}
            AND is_hidden = false
          GROUP BY bucket
          ORDER BY bucket ASC
        `),
        db.execute(sql`
          SELECT
            ${orderBucketExpr} AS bucket,
            ${orderBucketExpr}::text AS date,
            count(*) AS orders,
            coalesce(sum(coalesce(nullif(o.price_lek, 0), p.total_price_lek, 0)), 0) AS revenue
          FROM orders o
          INNER JOIN users u ON u.id = o.user_id
          LEFT JOIN projects p ON p.id = o.project_id
          WHERE o.created_at >= ${start} AND o.created_at < ${end}
            AND u.is_hidden = false
            AND o.status <> 'cancelled'
          GROUP BY bucket
          ORDER BY bucket ASC
        `),
        db.select({
          count: count(),
          total: sql<number>`coalesce(sum(${orderAmountSql}), 0)`,
        })
          .from(ordersTable)
          .innerJoin(usersTable, eq(ordersTable.userId, usersTable.id))
          .leftJoin(projectsTable, eq(ordersTable.projectId, projectsTable.id))
          .where(and(notHiddenUser, activeOrder, inPrevCreatedRange)),
        db.select({ count: count() }).from(usersTable).where(inPrevUserRange),
        db.select({ count: count() }).from(projectsTable)
          .innerJoin(usersTable, eq(projectsTable.userId, usersTable.id))
          .where(and(notHiddenUser, eq(projectsTable.status, "draft"))),
        db.select({ count: count() }).from(projectsTable)
          .innerJoin(usersTable, eq(projectsTable.userId, usersTable.id))
          .where(and(notHiddenUser, eq(projectsTable.status, "draft"), inProjectRange)),
        db.select({ count: sql<number>`count(distinct ${ordersTable.userId})` })
          .from(ordersTable)
          .innerJoin(usersTable, eq(ordersTable.userId, usersTable.id))
          .where(and(notHiddenUser, activeOrder, inCreatedRange)),
        db.select({
          hours: sql<number>`coalesce(avg(extract(epoch from (${ordersTable.updatedAt} - ${ordersTable.createdAt})) / 3600.0), 0)`,
        })
          .from(ordersTable)
          .innerJoin(usersTable, eq(ordersTable.userId, usersTable.id))
          .where(and(notHiddenUser, earnedStatuses, inEarnedRange)),
        db.execute(sql`
          SELECT count(*)::int AS count FROM (
            SELECT o.user_id
            FROM orders o
            INNER JOIN users u ON u.id = o.user_id
            WHERE u.is_hidden = false
              AND o.status <> 'cancelled'
              AND o.created_at >= ${start} AND o.created_at < ${end}
            GROUP BY o.user_id
            HAVING count(*) > 1
          ) t
        `),
        db
          .select({
            label: bookSizesTable.label,
            count: count(),
            revenue: sql<number>`coalesce(sum(${orderAmountSql}), 0)`,
          })
          .from(ordersTable)
          .innerJoin(usersTable, eq(ordersTable.userId, usersTable.id))
          .innerJoin(projectsTable, eq(ordersTable.projectId, projectsTable.id))
          .innerJoin(bookSizesTable, eq(projectsTable.bookSizeId, bookSizesTable.id))
          .where(and(notHiddenUser, activeOrder, inCreatedRange))
          .groupBy(bookSizesTable.id, bookSizesTable.label)
          .orderBy(desc(count()))
          .limit(4),
      ]);

      const toNum = (v: unknown) => {
        const n = Number(v);
        return Number.isFinite(n) ? n : 0;
      };
      const firstRow = (exec: { rows?: unknown[] } | unknown[]) => {
        const rows = Array.isArray(exec) ? exec : exec.rows || [];
        return (rows[0] || {}) as Record<string, unknown>;
      };

      const traffic = firstRow(trafficRange);
      const trafficWas = firstRow(trafficPrev);
      const ordersN = toNum(ordersInRange.count);
      const revenueN = toNum(revenueRange.total);
      const visitorsN = toNum(traffic.visitors);
      const wpN = toNum(traffic.wp_clicks);
      const pageViewsN = toNum(traffic.page_views);
      const newUsersN = toNum(usersInRange.count);
      const prevVisitors = toNum(trafficWas.visitors);
      const prevWp = toNum(trafficWas.wp_clicks);
      const prevOrdersN = toNum(ordersPrev.count);
      const prevRevenueN = toNum(ordersPrev.total);
      const prevUsersN = toNum(usersPrev.count);
      const avgOrderValue = ordersN > 0 ? Math.round(revenueN / ordersN) : 0;
      const conversionRate = visitorsN > 0 ? Math.round((ordersN / visitorsN) * 1000) / 10 : 0;
      const uniqueBuyers = toNum(buyersRange.count);
      const repeatCustomers = toNum(firstRow(repeatRows).count);

      const ordersByStatus: Record<string, { count: number; revenue: number }> = {};
      for (const row of statusRows) {
        ordersByStatus[row.status] = {
          count: toNum(row.count),
          revenue: toNum(row.revenue),
        };
      }

      const pipeline: Record<string, { count: number; revenue: number }> = {
        pending: { count: 0, revenue: 0 },
        confirmed: { count: 0, revenue: 0 },
        printing: { count: 0, revenue: 0 },
        shipped: { count: 0, revenue: 0 },
      };
      for (const row of livePipelineRows) {
        pipeline[row.status] = {
          count: toNum(row.count),
          revenue: toNum(row.revenue),
        };
      }
      const pendingOrders = pipeline.pending.count;

      return {
        range,
        rangeLabel,
        rangeStart: start.toISOString(),
        rangeEnd: end.toISOString(),
        grain,
        timezone: ADMIN_STATS_TZ,
        cachedUntil: new Date(Date.now() + STATS_TTL_MS).toISOString(),
        // Lifetime / ops
        totalUsers: usersCount.count,
        totalOrders: ordersCount.count,
        totalProjects: projectsCount.count,
        pendingOrders,
        revenue: toNum(revenueAll.total),
        earned: toNum(earnedAll.total),
        wpClicksTotal: toNum(wpClicksTotal.count),
        pipeline,
        draftProjects: toNum(draftsAll.count),
        // Period-scoped
        visitors: visitorsN,
        pageViews: pageViewsN,
        wpClicks: wpN,
        newUsers: newUsersN,
        newProjects: toNum(projectsInRange.count),
        orders: ordersN,
        revenuePeriod: revenueN,
        earnedPeriod: toNum(earnedRange.total),
        avgOrderValue,
        conversionRate,
        uniqueBuyers,
        repeatCustomers,
        draftProjectsPeriod: toNum(draftsPeriod.count),
        fulfillmentHours: Math.round(toNum(fulfillment.hours) * 10) / 10,
        topSizes: topSizeRows.map((r) => ({
          label: r.label,
          orders: toNum(r.count),
          revenue: toNum(r.revenue),
        })),
        prev: {
          visitors: prevVisitors,
          wpClicks: prevWp,
          orders: prevOrdersN,
          revenue: prevRevenueN,
          newUsers: prevUsersN,
        },
        deltas: {
          visitors: pctChange(visitorsN, prevVisitors),
          wpClicks: pctChange(wpN, prevWp),
          orders: pctChange(ordersN, prevOrdersN),
          revenue: pctChange(revenueN, prevRevenueN),
          newUsers: pctChange(newUsersN, prevUsersN),
        },
        ordersByStatus,
        visitorsToday: range === "today" ? visitorsN : undefined,
        visitorsWeek: range === "week" ? visitorsN : undefined,
        visitorsMonth: range === "month" ? visitorsN : undefined,
        usersToday: range === "today" ? newUsersN : undefined,
        usersWeek: range === "week" ? newUsersN : undefined,
        ordersThisMonth: range === "month" ? ordersN : undefined,
        revenueMonth: range === "month" ? revenueN : undefined,
        earnedMonth: range === "month" ? toNum(earnedRange.total) : undefined,
        recentOrders,
        recentUsers: recentUsers.map((u) => ({
          id: u.id,
          name: u.name,
          phone: u.phone ?? null,
          email: publicAdminEmail(u.email),
          createdAt: u.createdAt,
        })),
        chartData: chartRows.rows,
        regChartData: regRows.rows,
        orderChartData: orderChartRows.rows,
      };
    },
    { refresh },
  );

  const meta = adminStatsCacheMeta(range);
  const body = {
    ...(payload as Record<string, unknown>),
    cache: { ...meta, cached: hit },
    cachedUntil: new Date(Date.now() + meta.ttlSec * 1000).toISOString(),
  };

  res.setHeader("X-Admin-Stats-Cache", hit ? "HIT" : "MISS");
  res.json(body);
});

// GET /admin/stats/pulse — tiny live ops snapshot for the sidebar (45s cache).
router.get("/admin/stats/pulse", requireAdmin, async (req, res): Promise<void> => {
  const refresh =
    req.query.refresh === "1" ||
    req.query.refresh === "true" ||
    req.query.refresh === "yes";

  const { payload, hit } = await getOrComputeAdminPulse(async () => {
    const today = resolveStatsRange("today");
    const orderAmountSql = sql<number>`coalesce(nullif(${ordersTable.priceLek}, 0), ${projectsTable.totalPriceLek}, 0)`;
    const openStatuses = inArray(ordersTable.status, ["pending", "confirmed", "printing", "shipped"]);

    const [liveRows, [todayOrders], traffic] = await Promise.all([
      db
        .select({
          status: ordersTable.status,
          count: count(),
          revenue: sql<number>`coalesce(sum(${orderAmountSql}), 0)`,
        })
        .from(ordersTable)
        .innerJoin(usersTable, eq(ordersTable.userId, usersTable.id))
        .leftJoin(projectsTable, eq(ordersTable.projectId, projectsTable.id))
        .where(and(notHiddenUser, openStatuses))
        .groupBy(ordersTable.status),
      db.select({ count: count() }).from(ordersTable)
        .innerJoin(usersTable, eq(ordersTable.userId, usersTable.id))
        .where(and(
          notHiddenUser,
          ne(ordersTable.status, "cancelled"),
          gte(ordersTable.createdAt, today.start),
          lt(ordersTable.createdAt, today.end),
        )),
      db.execute(sql`
        SELECT count(distinct ip) FILTER (WHERE event = 'page_view') AS visitors
        FROM site_analytics
        WHERE event = 'page_view'
          AND created_at >= ${today.start} AND created_at < ${today.end}
      `),
    ]);

    const toNum = (v: unknown) => {
      const n = Number(v);
      return Number.isFinite(n) ? n : 0;
    };
    const pipeline: Record<string, { count: number; revenue: number }> = {
      pending: { count: 0, revenue: 0 },
      confirmed: { count: 0, revenue: 0 },
      printing: { count: 0, revenue: 0 },
      shipped: { count: 0, revenue: 0 },
    };
    for (const row of liveRows) {
      pipeline[row.status] = { count: toNum(row.count), revenue: toNum(row.revenue) };
    }
    const trafficRow = ((traffic as { rows?: Array<Record<string, unknown>> }).rows || [])[0] || {};

    return {
      pending: pipeline.pending.count,
      pendingRevenue: pipeline.pending.revenue,
      confirmed: pipeline.confirmed.count,
      printing: pipeline.printing.count,
      shipped: pipeline.shipped.count,
      todayOrders: toNum(todayOrders.count),
      todayVisitors: toNum(trafficRow.visitors),
      updatedAt: new Date().toISOString(),
    };
  }, { refresh });

  res.setHeader("X-Admin-Pulse-Cache", hit ? "HIT" : "MISS");
  res.json(payload);
});

// GET /admin/users
router.get("/admin/users", requireAdmin, async (req, res): Promise<void> => {
  const page = parseInt((req.query.page as string) || "1", 10);
  const limit = Math.min(parseInt((req.query.limit as string) || "50", 10), 5000);
  const search = req.query.search as string | undefined;
  const filter = ((req.query.filter as string) || "all").trim().toLowerCase();
  const source = typeof req.query.source === "string" ? req.query.source.trim() : "";
  const offset = (page - 1) * limit;

  const searchClause = search
    ? or(
        ilike(usersTable.name, `%${search}%`),
        sql`${(usersTable as any).phone} ILIKE ${"%" + search + "%"}`,
        ilike(usersTable.email, `%${search}%`),
      )
    : undefined;

  let filterClause: ReturnType<typeof eq> | ReturnType<typeof sql> | undefined;
  switch (filter) {
    case "ordered":
      filterClause = sql`EXISTS (SELECT 1 FROM orders o WHERE o.user_id = ${usersTable.id})`;
      break;
    case "not_ordered":
      filterClause = sql`NOT EXISTS (SELECT 1 FROM orders o WHERE o.user_id = ${usersTable.id})`;
      break;
    case "has_projects":
      filterClause = sql`EXISTS (SELECT 1 FROM projects p WHERE p.user_id = ${usersTable.id})`;
      break;
    case "no_projects":
      filterClause = sql`NOT EXISTS (SELECT 1 FROM projects p WHERE p.user_id = ${usersTable.id})`;
      break;
    case "banned":
      filterClause = eq(usersTable.isBanned, true);
      break;
    case "active":
      filterClause = eq(usersTable.isBanned, false);
      break;
    case "admin":
      filterClause = eq(usersTable.role, "admin");
      break;
    case "user":
      filterClause = eq(usersTable.role, "user");
      break;
    default:
      filterClause = undefined;
  }

  // Hidden accounts (e.g. the auto-provisioned super-admin) never appear in this list.
  const clauses = [notHiddenUser];
  if (searchClause) clauses.push(searchClause);
  if (filterClause) clauses.push(filterClause as typeof notHiddenUser);
  if (source === "Unknown") {
    clauses.push(sql`(${usersTable.acquisitionSource} IS NULL OR ${usersTable.acquisitionSource} = 'Unknown')`);
  } else if (source) {
    clauses.push(eq(usersTable.acquisitionSource, source));
  }
  const whereClause = and(...clauses);

  const [users, [total]] = await Promise.all([
    db
      .select({
        id: usersTable.id,
        name: usersTable.name,
        email: usersTable.email,
        phone: sql<string>`${(usersTable as any).phone}`,
        role: usersTable.role,
        isBanned: usersTable.isBanned,
        booksDisabled: (usersTable as any).booksDisabled,
        lastLoginAt: usersTable.lastLoginAt,
        adminNote: (usersTable as any).adminNote,
        acquisitionSource: usersTable.acquisitionSource,
        acquisitionCampaign: usersTable.acquisitionCampaign,
        acquisitionDetail: usersTable.acquisitionDetail,
        createdAt: usersTable.createdAt,
        updatedAt: usersTable.updatedAt,
      })
      .from(usersTable)
      .where(whereClause)
      .limit(limit)
      .offset(offset)
      .orderBy(desc(usersTable.createdAt)),
    db.select({ count: count() }).from(usersTable).where(whereClause),
  ]);

  // Fetch order/project counts per user — these two lookups are independent
  // of each other, so run them concurrently rather than back-to-back.
  const userIds = users.map((u) => u.id);
  let orderCounts: Record<number, number> = {};
  let projectCounts: Record<number, number> = {};
  if (userIds.length > 0) {
    const [oCounts, pCounts] = await Promise.all([
      db.execute(sql`
        SELECT user_id, count(*)::int AS cnt FROM orders WHERE user_id = ANY(${sql.raw(`ARRAY[${userIds.join(",")}]`)}) GROUP BY user_id
      `),
      db.execute(sql`
        SELECT user_id, count(*)::int AS cnt FROM projects WHERE user_id = ANY(${sql.raw(`ARRAY[${userIds.join(",")}]`)}) GROUP BY user_id
      `),
    ]);
    for (const r of oCounts.rows as any[]) orderCounts[r.user_id] = r.cnt;
    for (const r of pCounts.rows as any[]) projectCounts[r.user_id] = r.cnt;
  }

  const enriched = users.map((u) => ({
    ...u,
    email: publicAdminEmail(u.email) ?? "",
    orderCount: orderCounts[u.id] || 0,
    projectCount: projectCounts[u.id] || 0,
  }));

  res.json({ data: enriched, total: total.count, page, limit, filter });
});

// POST /admin/users — create user. Regular users are created by phone (matching public
// registration); admins can instead be created by email since they don't need the phone
// login flow — useful for staff/back-office accounts that shouldn't have a public phone tied to them.
router.post("/admin/users", requireAdmin, async (req, res): Promise<void> => {
  const { phone, email, name, password, role = "user" } = req.body;
  if (!password) {
    res.status(400).json({ error: "Password is required" });
    return;
  }
  if (!phone && !email) {
    res.status(400).json({ error: "Either a phone number or an email is required" });
    return;
  }
  if (phone && !/^\+\d{6,15}$/.test(phone)) {
    res.status(400).json({ error: "Invalid phone number format (e.g. +35568123456)" });
    return;
  }
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    res.status(400).json({ error: "Invalid email format" });
    return;
  }

  const existing = await db
    .select({ id: usersTable.id })
    .from(usersTable)
    .where(
      phone && email
        ? or(eq((usersTable as any).phone, phone), eq(usersTable.email, email))
        : phone
          ? eq((usersTable as any).phone, phone)
          : eq(usersTable.email, email),
    );
  if (existing.length > 0) {
    res.status(409).json({ error: phone ? "Phone number already registered" : "Email already registered" });
    return;
  }

  const passwordHash = await hashPassword(password);
  // Email-only accounts (typically admins) use the email as-is; phone accounts still
  // need a synthetic email to satisfy the NOT NULL/unique constraint on that column.
  const finalEmail = email || `${phone.replace(/\D/g, "")}@ph.local`;
  const [user] = await db
    .insert(usersTable)
    .values({
      email: finalEmail, phone: (phone || null) as any, name: name || null, passwordHash, role, emailVerified: true,
      acquisitionSource: "Admin",
      acquisitionDetail: "Created in admin",
    })
    .returning({
      id: usersTable.id, name: usersTable.name, email: usersTable.email,
      role: usersTable.role, isBanned: usersTable.isBanned, createdAt: usersTable.createdAt,
    });
  res.status(201).json({ ...user, phone: phone || null });
});

// PATCH /admin/users/:userId
router.patch(
  "/admin/users/:userId",
  requireAdmin,
  async (req, res): Promise<void> => {
    const raw = Array.isArray(req.params.userId)
      ? req.params.userId[0]
      : req.params.userId;
    const userId = parseInt(raw, 10);
    if (isNaN(userId)) {
      res.status(400).json({ error: "Invalid user ID" });
      return;
    }

    const { name, email, phone, role, emailVerified, isBanned, booksDisabled, adminNote, password } = req.body;

    if (!(await findVisibleUser(userId))) {
      res.status(404).json({ error: "User not found" });
      return;
    }

    if (password !== undefined && password !== null && password !== "") {
      if (typeof password !== "string" || password.length < 8) {
        res.status(400).json({ error: "Password must be at least 8 characters" });
        return;
      }
      if (password.length > 128) {
        res.status(400).json({ error: "Password is too long" });
        return;
      }
    }

    if (phone !== undefined && phone !== null && phone !== "" && !/^\+\d{6,15}$/.test(phone)) {
      res.status(400).json({ error: "Invalid phone number format (e.g. +35568123456)" });
      return;
    }
    // Empty / omitted email is fine (phone-only members). Only validate when a real value is sent.
    const emailProvided = email !== undefined && email !== null && String(email).trim() !== "";
    if (emailProvided && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email).trim())) {
      res.status(400).json({ error: "Invalid email format" });
      return;
    }
    if (emailProvided && isSyntheticPhoneEmail(String(email).trim())) {
      res.status(400).json({ error: "Invalid email format" });
      return;
    }

    const [current] = await db
      .select({
        email: usersTable.email,
        phone: usersTable.phone,
      })
      .from(usersTable)
      .where(eq(usersTable.id, userId))
      .limit(1);
    if (!current) {
      res.status(404).json({ error: "User not found" });
      return;
    }

    const nextPhone =
      phone !== undefined ? (phone || null) : (current.phone as string | null);
    const nextEmail = emailProvided
      ? String(email).trim().toLowerCase()
      : isSyntheticPhoneEmail(current.email) && nextPhone
        ? phoneLocalEmail(nextPhone)
        : current.email;

    // Pre-check for conflicts with OTHER users (same convention as user creation) —
    // excludes the user being edited so re-saving their own unchanged value doesn't 409.
    const conflictConds = [];
    if (nextEmail !== current.email) conflictConds.push(eq(usersTable.email, nextEmail));
    if (nextPhone && nextPhone !== current.phone) {
      conflictConds.push(eq(usersTable.phone, nextPhone));
    }
    if (conflictConds.length > 0) {
      const existing = await db
        .select({ id: usersTable.id })
        .from(usersTable)
        .where(and(ne(usersTable.id, userId), or(...conflictConds)))
        .limit(1);
      if (existing.length > 0) {
        res.status(409).json({
          error: nextEmail !== current.email ? "Email already registered" : "Phone number already registered",
        });
        return;
      }
    }

    const updates: Partial<typeof usersTable.$inferInsert> = {};
    if (name !== undefined) updates.name = name;
    if (nextEmail !== current.email) updates.email = nextEmail;
    if (phone !== undefined) updates.phone = nextPhone;
    if (role !== undefined) updates.role = role;
    if (emailVerified !== undefined) updates.emailVerified = emailVerified;
    if (isBanned !== undefined) {
      const nextBanned = Boolean(isBanned);
      if (nextBanned && userId === req.user!.id) {
        res.status(400).json({ error: "You cannot ban your own account" });
        return;
      }
      updates.isBanned = nextBanned;
      // Kick them out: revoke refresh session so they can't mint a new access token.
      if (nextBanned) {
        updates.refreshToken = null;
      }
    }
    if (booksDisabled !== undefined) {
      (updates as any).booksDisabled = Boolean(booksDisabled);
    }
    if (adminNote !== undefined) (updates as any).adminNote = adminNote || null;

    // Admin-set password: hash with bcrypt (12) and kill all existing sessions.
    if (typeof password === "string" && password.length >= 8) {
      updates.passwordHash = await hashPassword(password);
      updates.refreshToken = null;
      updates.resetPasswordToken = null;
      updates.resetPasswordExpires = null;
      updates.failedLoginAttempts = 0;
      updates.lockedUntil = null;
    }

    if (Object.keys(updates).length === 0) {
      res.status(400).json({ error: "No updates provided" });
      return;
    }

    let user: any;
    try {
      [user] = await db
        .update(usersTable)
        .set(updates)
        .where(eq(usersTable.id, userId))
        .returning({
          id: usersTable.id,
          name: usersTable.name,
          email: usersTable.email,
          phone: usersTable.phone,
          role: usersTable.role,
          isBanned: usersTable.isBanned,
          booksDisabled: (usersTable as any).booksDisabled,
          adminNote: (usersTable as any).adminNote,
          createdAt: usersTable.createdAt,
          updatedAt: usersTable.updatedAt,
        });
    } catch (err: any) {
      const code = err?.code ?? err?.cause?.code;
      if (code === "23505") {
        res.status(409).json({ error: "Email or phone number already registered" });
        return;
      }
      throw err;
    }

    if (!user) {
      res.status(404).json({ error: "User not found" });
      return;
    }

    invalidateCachedUser(userId);
    if (typeof password === "string" && password.length >= 8) {
      logger.info({ userId, adminId: req.user!.id }, "Admin reset user password");
    }
    res.json({ ...user, email: publicAdminEmail(user.email) ?? "" });
  },
);

// GET /admin/users/:userId/detail — albums, orders, photo/pdf counts for manage panel
router.get(
  "/admin/users/:userId/detail",
  requireAdmin,
  async (req, res): Promise<void> => {
    const userId = parseInt(String(req.params.userId), 10);
    if (isNaN(userId)) { res.status(400).json({ error: "Invalid user ID" }); return; }
    const user = await findVisibleUser(userId);
    if (!user) { res.status(404).json({ error: "User not found" }); return; }

    const [full] = await db
      .select({
        id: usersTable.id,
        name: usersTable.name,
        email: usersTable.email,
        phone: usersTable.phone,
        role: usersTable.role,
        isBanned: usersTable.isBanned,
        booksDisabled: (usersTable as any).booksDisabled,
        adminNote: (usersTable as any).adminNote,
        lastLoginAt: usersTable.lastLoginAt,
        createdAt: usersTable.createdAt,
        acquisitionSource: usersTable.acquisitionSource,
        acquisitionMedium: usersTable.acquisitionMedium,
        acquisitionCampaign: usersTable.acquisitionCampaign,
        acquisitionReferrer: usersTable.acquisitionReferrer,
        acquisitionLanding: usersTable.acquisitionLanding,
        acquisitionDetail: usersTable.acquisitionDetail,
        acquisitionFirstSource: usersTable.acquisitionFirstSource,
        acquisitionCapturedAt: usersTable.acquisitionCapturedAt,
      })
      .from(usersTable)
      .where(eq(usersTable.id, userId))
      .limit(1);

    const projects = await db
      .select({
        id: projectsTable.id,
        title: projectsTable.title,
        status: projectsTable.status,
        pageCount: projectsTable.pageCount,
        pdfUrl: projectsTable.pdfUrl,
        printAssetsWipedAt: projectsTable.printAssetsWipedAt,
        updatedAt: projectsTable.updatedAt,
        createdAt: projectsTable.createdAt,
      })
      .from(projectsTable)
      .where(eq(projectsTable.userId, userId))
      .orderBy(desc(projectsTable.updatedAt));

    const orders = await db
      .select({
        id: ordersTable.id,
        projectId: ordersTable.projectId,
        status: ordersTable.status,
        priceLek: ordersTable.priceLek,
        createdAt: ordersTable.createdAt,
      })
      .from(ordersTable)
      .where(eq(ordersTable.userId, userId))
      .orderBy(desc(ordersTable.createdAt));

    const projectIds = projects.map((p) => p.id);
    let photoFileCount = 0;
    let pdfCount = 0;
    if (projectIds.length > 0) {
      const pages = await db
        .select({ contentJson: projectPagesTable.contentJson })
        .from(projectPagesTable)
        .where(inArray(projectPagesTable.projectId, projectIds));
      const names = collectUploadFilenamesFromPages(pages.map((p) => p.contentJson));
      photoFileCount = resolveAlbumUploadFiles(names).length;
      pdfCount = projects.filter((p) => p.pdfUrl).length;
    }

    res.json({
      user: {
        ...full,
        email: publicAdminEmail(full?.email) ?? "",
      },
      projects,
      orders,
      stats: {
        projectCount: projects.length,
        orderCount: orders.length,
        pdfCount,
        photoFileCount,
      },
    });
  },
);

// GET /admin/users/:userId/photos-zip — all client photos across their albums
router.get(
  "/admin/users/:userId/photos-zip",
  (req, _res, next) => {
    if (!req.headers.authorization && typeof req.query.token === "string" && req.query.token) {
      req.headers.authorization = `Bearer ${req.query.token}`;
    }
    next();
  },
  requireAdmin,
  async (req, res): Promise<void> => {
    const userId = parseInt(String(req.params.userId), 10);
    if (isNaN(userId)) { res.status(400).json({ error: "Invalid user ID" }); return; }
    if (!(await findVisibleUser(userId))) { res.status(404).json({ error: "User not found" }); return; }

    const projects = await db
      .select({ id: projectsTable.id, title: projectsTable.title })
      .from(projectsTable)
      .where(eq(projectsTable.userId, userId));
    if (!projects.length) {
      res.status(404).json({ error: "This user has no albums." });
      return;
    }
    const pages = await db
      .select({ contentJson: projectPagesTable.contentJson })
      .from(projectPagesTable)
      .where(inArray(projectPagesTable.projectId, projects.map((p) => p.id)));
    const names = collectUploadFilenamesFromPages(pages.map((p) => p.contentJson));
    const files = resolveAlbumUploadFiles(names);
    if (!files.length) {
      res.status(404).json({
        error: names.length
          ? "Album photos are referenced but missing on disk. Check the /data volume."
          : "No uploaded client photos found for this user.",
      });
      return;
    }

    const zipName = `user-${userId}-photos.zip`;
    res.setHeader("Content-Type", "application/zip");
    res.setHeader("Content-Disposition", `attachment; filename="${zipName}"`);
    res.setHeader("Cache-Control", "private, no-store");
    (req as { headers: Record<string, unknown> }).headers["x-no-compression"] = "1";
    try {
      await streamStoreZip(
        files.map((f) => ({ name: zipEntryName(f.filename), path: f.path })),
        res,
      );
      res.end();
    } catch (err) {
      logger.error({ err, userId }, "Admin user photos zip failed");
      if (!res.headersSent) {
        res.status(500).json({ error: "Failed to build photos zip" });
      } else {
        res.destroy(err instanceof Error ? err : undefined);
      }
    }
  },
);

// DELETE /admin/users/:userId/pdfs — clear all print PDFs for this user's albums
router.delete(
  "/admin/users/:userId/pdfs",
  requireAdmin,
  async (req, res): Promise<void> => {
    const userId = parseInt(String(req.params.userId), 10);
    if (isNaN(userId)) { res.status(400).json({ error: "Invalid user ID" }); return; }
    if (!(await findVisibleUser(userId))) { res.status(404).json({ error: "User not found" }); return; }

    const projects = await db
      .select({ id: projectsTable.id })
      .from(projectsTable)
      .where(eq(projectsTable.userId, userId));

    let cleared = 0;
    for (const p of projects) {
      deleteProjectPdfFile(p.id);
      await db
        .update(projectsTable)
        .set({ pdfUrl: null })
        .where(eq(projectsTable.id, p.id));
      cleared += 1;
    }
    logger.info({ userId, cleared, adminId: req.user!.id }, "Admin cleared user PDFs");
    res.json({ success: true, cleared });
  },
);

// DELETE /admin/users/:userId/photos — wipe server photo files + clear album image slots
router.delete(
  "/admin/users/:userId/photos",
  requireAdmin,
  async (req, res): Promise<void> => {
    const userId = parseInt(String(req.params.userId), 10);
    if (isNaN(userId)) { res.status(400).json({ error: "Invalid user ID" }); return; }
    if (!(await findVisibleUser(userId))) { res.status(404).json({ error: "User not found" }); return; }

    const alsoPdfs = req.query.pdfs === "1" || req.query.pdfs === "true";

    const projects = await db
      .select({ id: projectsTable.id })
      .from(projectsTable)
      .where(eq(projectsTable.userId, userId));
    const projectIds = projects.map((p) => p.id);
    if (!projectIds.length) {
      res.json({ success: true, filesRemoved: 0, slotsCleared: 0, pdfsCleared: 0 });
      return;
    }

    const pages = await db
      .select({
        id: projectPagesTable.id,
        contentJson: projectPagesTable.contentJson,
      })
      .from(projectPagesTable)
      .where(inArray(projectPagesTable.projectId, projectIds));

    const names = collectUploadFilenamesFromPages(pages.map((p) => p.contentJson));
    const filesRemoved = await deleteAlbumUploadFiles(names, projectIds);

    let slotsCleared = 0;
    for (const page of pages) {
      const { contentJson, cleared } = stripUploadSrcsFromContentJson(page.contentJson);
      if (cleared <= 0) continue;
      slotsCleared += cleared;
      await db
        .update(projectPagesTable)
        .set({ contentJson })
        .where(eq(projectPagesTable.id, page.id));
    }

    let pdfsCleared = 0;
    if (alsoPdfs) {
      for (const p of projects) {
        deleteProjectPdfFile(p.id);
        await db
          .update(projectsTable)
          .set({ pdfUrl: null })
          .where(eq(projectsTable.id, p.id));
        pdfsCleared += 1;
      }
    }

    logger.info(
      { userId, filesRemoved, slotsCleared, pdfsCleared, adminId: req.user!.id },
      "Admin wiped user album photos",
    );
    res.json({
      success: true,
      filesRemoved,
      slotsCleared,
      pdfsCleared,
      note: "Device-local IndexedDB photos on the customer's phone/PC cannot be deleted remotely.",
    });
  },
);

// DELETE /admin/users/:userId
router.delete(
  "/admin/users/:userId",
  requireAdmin,
  async (req, res): Promise<void> => {
    const raw = Array.isArray(req.params.userId)
      ? req.params.userId[0]
      : req.params.userId;
    const userId = parseInt(raw, 10);
    if (isNaN(userId)) {
      res.status(400).json({ error: "Invalid user ID" });
      return;
    }
    if (!(await findVisibleUser(userId))) {
      res.status(404).json({ error: "User not found" });
      return;
    }
    await db.delete(usersTable).where(eq(usersTable.id, userId));
    res.json({ success: true });
  },
);

// GET /admin/orders
router.get("/admin/orders", requireAdmin, async (req, res): Promise<void> => {
  const page = parseInt((req.query.page as string) || "1", 10);
  const limit = parseInt((req.query.limit as string) || "50", 10);
  const status = req.query.status as string | undefined;
  const userId = req.query.userId ? parseInt(req.query.userId as string, 10) : undefined;
  const offset = (page - 1) * limit;

  const clauses = [notHiddenUser];
  if (status) clauses.push(eq(ordersTable.status, status as typeof ordersTable.status._.data));
  if (userId && !isNaN(userId)) clauses.push(eq(ordersTable.userId, userId));
  const whereClause = and(...clauses);

  const [orders, [total]] = await Promise.all([
    db
      .select({
        id: ordersTable.id,
        userId: ordersTable.userId,
        projectId: ordersTable.projectId,
        status: ordersTable.status,
        priceLek: ordersTable.priceLek,
        notes: ordersTable.notes,
        adminNote: (ordersTable as any).adminNote,
        createdAt: ordersTable.createdAt,
        userName: usersTable.name,
        userPhone: sql<string>`${usersTable.phone}`,
        projectTitle: projectsTable.title,
        projectPageCount: projectsTable.pageCount,
        pdfUrl: projectsTable.pdfUrl,
        printAssetsWipedAt: projectsTable.printAssetsWipedAt,
      })
      .from(ordersTable)
      .innerJoin(usersTable, eq(ordersTable.userId, usersTable.id))
      .leftJoin(projectsTable, eq(ordersTable.projectId, projectsTable.id))
      .where(whereClause)
      .limit(limit)
      .offset(offset)
      .orderBy(desc(ordersTable.createdAt)),
    db.select({ count: count() })
      .from(ordersTable)
      .innerJoin(usersTable, eq(ordersTable.userId, usersTable.id))
      .where(whereClause),
  ]);

  res.json({ data: orders, total: total.count, page, limit });
});

// DELETE /admin/orders/:orderId/pdf — manual admin clear only (never auto on deploy).
router.delete(
  "/admin/orders/:orderId/pdf",
  requireAdmin,
  async (req, res): Promise<void> => {
    const orderId = parseInt(req.params.orderId as string, 10);
    if (isNaN(orderId)) { res.status(400).json({ error: "Invalid order ID" }); return; }
    const [order] = await db
      .select({ projectId: ordersTable.projectId })
      .from(ordersTable)
      .where(eq(ordersTable.id, orderId))
      .limit(1);
    if (!order) { res.status(404).json({ error: "Order not found" }); return; }
    // Manual clear only. Ordered status stays ordered.
    deleteProjectPdfFile(order.projectId);
    await db
      .update(projectsTable)
      .set({ pdfUrl: null })
      .where(eq(projectsTable.id, order.projectId));
    res.json({ success: true });
  },
);

// GET /admin/orders/:orderId/images-zip — STORE zip of unique client-uploaded
// photos actually used in the album (on-demand from /data uploads; no pre-build).
router.get(
  "/admin/orders/:orderId/images-zip",
  // <a download> cannot set Authorization — same ?token= bridge as PDF download.
  (req, _res, next) => {
    if (!req.headers.authorization && typeof req.query.token === "string" && req.query.token) {
      req.headers.authorization = `Bearer ${req.query.token}`;
    }
    next();
  },
  requireAdmin,
  async (req, res): Promise<void> => {
    const orderId = parseInt(req.params.orderId as string, 10);
    if (isNaN(orderId)) {
      res.status(400).json({ error: "Invalid order ID" });
      return;
    }

    const [order] = await db
      .select({
        id: ordersTable.id,
        projectId: ordersTable.projectId,
        projectTitle: projectsTable.title,
      })
      .from(ordersTable)
      .leftJoin(projectsTable, eq(ordersTable.projectId, projectsTable.id))
      .where(eq(ordersTable.id, orderId))
      .limit(1);
    if (!order) {
      res.status(404).json({ error: "Order not found" });
      return;
    }

    try {
      await assertPrintAssetsAvailable(order.projectId);
    } catch (err) {
      if ((err as any)?.code === "PRINT_ASSETS_WIPED" || (err instanceof Error && err.message === "PRINT_ASSETS_WIPED")) {
        res.status(410).json({
          error: "Print assets were removed by Auto Wiper. Photos zip is no longer available.",
          code: "PRINT_ASSETS_WIPED",
        });
        return;
      }
      throw err;
    }

    const pages = await db
      .select({ contentJson: projectPagesTable.contentJson })
      .from(projectPagesTable)
      .where(eq(projectPagesTable.projectId, order.projectId));

    const filenames = collectUploadFilenamesFromPages(pages.map((p) => p.contentJson));
    const files = resolveAlbumUploadFiles(filenames);
    if (files.length === 0) {
      res.status(404).json({
        error: filenames.length
          ? "Album photos are referenced but missing on disk. Check the /data volume."
          : "This album has no uploaded client photos to download.",
      });
      return;
    }

    const downloadName = safeZipDownloadBasename(order.projectTitle, order.id);
    // application/zip is not compressible — still opt out so middleware never wraps bytes.
    res.setHeader("Content-Type", "application/zip");
    res.setHeader("Content-Disposition", `attachment; filename="${downloadName}"`);
    res.setHeader("Cache-Control", "no-store");
    (req as { headers: Record<string, unknown> }).headers["x-no-compression"] = "1";

    try {
      const result = await streamStoreZip(
        files.map((f) => ({ name: zipEntryName(f.filename), path: f.path })),
        res,
      );
      logger.info(
        { orderId, projectId: order.projectId, files: result.files, bytes: result.bytes },
        "Admin album images zip streamed",
      );
      res.end();
    } catch (err) {
      logger.error({ err, orderId }, "Admin album images zip failed");
      if (!res.headersSent) {
        res.status(500).json({ error: "Failed to build photos zip" });
      } else {
        res.destroy(err instanceof Error ? err : undefined);
      }
    }
  },
);

// POST /admin/orders/:orderId/regenerate-pdf — re-queue print PDF (e.g. after
// a failed generation left pdfUrl null while the order row exists).
router.post(
  "/admin/orders/:orderId/regenerate-pdf",
  requireAdmin,
  async (req, res): Promise<void> => {
    const orderId = parseInt(req.params.orderId as string, 10);
    if (isNaN(orderId)) { res.status(400).json({ error: "Invalid order ID" }); return; }
    const [order] = await db
      .select({ projectId: ordersTable.projectId })
      .from(ordersTable)
      .where(eq(ordersTable.id, orderId))
      .limit(1);
    if (!order) { res.status(404).json({ error: "Order not found" }); return; }

    try {
      await assertPrintAssetsAvailable(order.projectId);
    } catch (err) {
      if ((err as any)?.code === "PRINT_ASSETS_WIPED" || (err instanceof Error && err.message === "PRINT_ASSETS_WIPED")) {
        res.status(410).json({
          error: "Print assets were removed by Auto Wiper. Regenerate is locked.",
          code: "PRINT_ASSETS_WIPED",
        });
        return;
      }
      throw err;
    }

    // Ensure checkout status sticks even if an older PDF job demoted it.
    await db
      .update(projectsTable)
      .set({ status: "ordered" })
      .where(eq(projectsTable.id, order.projectId));

    try {
      // Wait up to ~55s so the admin click gets ready/failed — not a silent
      // background job that looks stuck forever in the UI.
      // allowMissingUploads: recover stuck orders (local-photo / missing files
      // print as blank slots; photos still on the volume are included).
      const result = await queueAndWaitProjectPdfGeneration(order.projectId, 90_000, {
        allowMissingUploads: true,
      });
      if (result.status === "failed") {
        res.status(400).json({
          error: result.error || "PDF generation failed",
          status: "failed",
        });
        return;
      }
      res.json({
        success: true,
        status: result.status,
        pdfUrl: result.pdfUrl,
        error: null,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "";
      const isCap = msg.startsWith("TOO_MANY_CONCURRENT_PDFS");
      const isMissing = msg.startsWith("MISSING_UPLOADS");
      const isLocal = msg.startsWith("UNRESOLVED_DEVICE_PHOTOS") || /device-local|local-photo/i.test(msg);
      if (!isCap && !isMissing && !isLocal) {
        logger.error({ err, orderId, projectId: order.projectId }, "Admin PDF regenerate failed");
      }
      res.status(isCap ? 429 : 400).json({
        error: isCap
          ? "Too many PDFs generating right now. Try again in a moment."
          : isMissing || isLocal
            ? msg
            : (msg || "Unable to generate PDF"),
        status: "failed",
      });
      return;
    }
  },
);

// PATCH /admin/orders/:orderId
router.patch(
  "/admin/orders/:orderId",
  requireAdmin,
  async (req, res): Promise<void> => {
    const raw = Array.isArray(req.params.orderId)
      ? req.params.orderId[0]
      : req.params.orderId;
    const orderId = parseInt(raw, 10);
    if (isNaN(orderId)) {
      res.status(400).json({ error: "Invalid order ID" });
      return;
    }

    const { status, notes, adminNote } = req.body;
    const updates: Partial<typeof ordersTable.$inferInsert> = {};
    if (status) updates.status = status;
    if (notes !== undefined) updates.notes = notes;
    if (adminNote !== undefined) (updates as any).adminNote = adminNote || null;

    const [order] = await db
      .update(ordersTable)
      .set({ ...updates, updatedAt: new Date() })
      .where(eq(ordersTable.id, orderId))
      .returning();

    invalidateAdminStatsCache();
    if (!order) {
      res.status(404).json({ error: "Order not found" });
      return;
    }

    res.json(order);
  },
);

// DELETE /admin/orders/:orderId — permanently remove the order (not soft-cancel).
// Also unlocks the linked project back to draft and deletes any print PDF.
router.delete(
  "/admin/orders/:orderId",
  requireAdmin,
  async (req, res): Promise<void> => {
    const orderId = parseInt(req.params.orderId as string, 10);
    if (isNaN(orderId)) {
      res.status(400).json({ error: "Invalid order ID" });
      return;
    }

    const [order] = await db
      .select({
        id: ordersTable.id,
        projectId: ordersTable.projectId,
      })
      .from(ordersTable)
      .where(eq(ordersTable.id, orderId))
      .limit(1);

    if (!order) {
      res.status(404).json({ error: "Order not found" });
      return;
    }

    await db.delete(ordersTable).where(eq(ordersTable.id, orderId));

    // Free the album for re-edit, but keep the print PDF file + pdfUrl forever.
    await db
      .update(projectsTable)
      .set({ status: "draft", updatedAt: new Date() })
      .where(eq(projectsTable.id, order.projectId));

    invalidatePendingBooksLimitCache();
    invalidateAdminStatsCache();

    res.json({ success: true });
  },
);

// GET /admin/categories
router.get(
  "/admin/categories",
  requireAdmin,
  async (_req, res): Promise<void> => {
    const categories = await db
      .select()
      .from(categoriesTable)
      .orderBy(categoriesTable.sortOrder);
    res.json(categories);
  },
);

// POST /admin/categories
router.post(
  "/admin/categories",
  requireAdmin,
  async (req, res): Promise<void> => {
    const { slug, nameAl, nameEn, iconEmoji, coverImage, sortOrder, isActive } =
      req.body;
    if (!slug || !nameAl || !nameEn || !iconEmoji) {
      res.status(400).json({ error: "slug, nameAl, nameEn, iconEmoji required" });
      return;
    }

    const [cat] = await db
      .insert(categoriesTable)
      .values({ slug, nameAl, nameEn, iconEmoji, coverImage, sortOrder: sortOrder ?? 0, isActive: isActive ?? true })
      .returning();

    res.status(201).json(cat);
  },
);

// PATCH /admin/categories/:categoryId
router.patch(
  "/admin/categories/:categoryId",
  requireAdmin,
  async (req, res): Promise<void> => {
    const raw = Array.isArray(req.params.categoryId)
      ? req.params.categoryId[0]
      : req.params.categoryId;
    const id = parseInt(raw, 10);
    if (isNaN(id)) { res.status(400).json({ error: "Invalid ID" }); return; }

    // Whitelist updatable fields — prevent mass assignment
    const { slug, nameAl, nameEn, iconEmoji, coverImage, sortOrder, isActive } = req.body;
    const patch: Record<string, unknown> = {};
    if (slug      !== undefined) patch.slug      = String(slug);
    if (nameAl    !== undefined) patch.nameAl    = String(nameAl);
    if (nameEn    !== undefined) patch.nameEn    = String(nameEn);
    if (iconEmoji !== undefined) patch.iconEmoji = String(iconEmoji);
    if (coverImage  !== undefined) patch.coverImage  = coverImage  ? String(coverImage)  : null;
    if (sortOrder !== undefined) patch.sortOrder = Number(sortOrder);
    if (isActive  !== undefined) patch.isActive  = Boolean(isActive);
    if (Object.keys(patch).length === 0) { res.status(400).json({ error: "No valid fields" }); return; }

    const [cat] = await db
      .update(categoriesTable)
      .set(patch)
      .where(eq(categoriesTable.id, id))
      .returning();

    if (!cat) { res.status(404).json({ error: "Not found" }); return; }
    res.json(cat);
  },
);

// DELETE /admin/categories/:categoryId
router.delete(
  "/admin/categories/:categoryId",
  requireAdmin,
  async (req, res): Promise<void> => {
    const raw = Array.isArray(req.params.categoryId)
      ? req.params.categoryId[0]
      : req.params.categoryId;
    const id = parseInt(raw, 10);
    if (isNaN(id)) { res.status(400).json({ error: "Invalid ID" }); return; }
    await db.delete(categoriesTable).where(eq(categoriesTable.id, id));
    res.json({ success: true });
  },
);

// POST /admin/subcategories
router.post(
  "/admin/subcategories",
  requireAdmin,
  async (req, res): Promise<void> => {
    const { categoryId, slug, nameAl, nameEn, previewImage, sortOrder, isActive } = req.body;
    if (!categoryId || !slug || !nameAl || !nameEn) {
      res.status(400).json({ error: "categoryId, slug, nameAl, nameEn required" });
      return;
    }
    const [sub] = await db
      .insert(subcategoriesTable)
      .values({ categoryId, slug, nameAl, nameEn, previewImage, sortOrder: sortOrder ?? 0, isActive: isActive ?? true })
      .returning();
    res.status(201).json(sub);
  },
);

// PATCH /admin/subcategories/:subcategoryId
router.patch(
  "/admin/subcategories/:subcategoryId",
  requireAdmin,
  async (req, res): Promise<void> => {
    const raw = Array.isArray(req.params.subcategoryId)
      ? req.params.subcategoryId[0]
      : req.params.subcategoryId;
    const id = parseInt(raw, 10);
    if (isNaN(id)) { res.status(400).json({ error: "Invalid ID" }); return; }

    const { categoryId, slug, nameAl, nameEn, previewImage, sortOrder, isActive } = req.body;
    const patch: Record<string, unknown> = {};
    if (categoryId    !== undefined) patch.categoryId    = Number(categoryId);
    if (slug          !== undefined) patch.slug          = String(slug);
    if (nameAl        !== undefined) patch.nameAl        = String(nameAl);
    if (nameEn        !== undefined) patch.nameEn        = String(nameEn);
    if (previewImage  !== undefined) patch.previewImage  = previewImage ? String(previewImage) : null;
    if (sortOrder     !== undefined) patch.sortOrder     = Number(sortOrder);
    if (isActive      !== undefined) patch.isActive      = Boolean(isActive);
    if (Object.keys(patch).length === 0) { res.status(400).json({ error: "No valid fields" }); return; }

    const [sub] = await db
      .update(subcategoriesTable)
      .set(patch)
      .where(eq(subcategoriesTable.id, id))
      .returning();
    if (!sub) { res.status(404).json({ error: "Not found" }); return; }
    res.json(sub);
  },
);

// DELETE /admin/subcategories/:subcategoryId
router.delete(
  "/admin/subcategories/:subcategoryId",
  requireAdmin,
  async (req, res): Promise<void> => {
    const raw = Array.isArray(req.params.subcategoryId)
      ? req.params.subcategoryId[0]
      : req.params.subcategoryId;
    const id = parseInt(raw, 10);
    if (isNaN(id)) { res.status(400).json({ error: "Invalid ID" }); return; }
    await db.delete(subcategoriesTable).where(eq(subcategoriesTable.id, id));
    res.json({ success: true });
  },
);

// GET /admin/templates
router.get(
  "/admin/templates",
  requireAdmin,
  async (_req, res): Promise<void> => {
    const templates = await db.select().from(templatesTable);
    res.json(templates);
  },
);

// POST /admin/templates
router.post(
  "/admin/templates",
  requireAdmin,
  async (req, res): Promise<void> => {
    const { subcategoryId, nameAl, nameEn, coverImageUrl, backCoverImageUrl, themeColors, fonts, isActive } = req.body;
    if (!subcategoryId || !nameAl || !nameEn || !coverImageUrl) {
      res.status(400).json({ error: "subcategoryId, nameAl, nameEn, coverImageUrl required" });
      return;
    }
    const [template] = await db
      .insert(templatesTable)
      .values({ subcategoryId, nameAl, nameEn, coverImageUrl, backCoverImageUrl, themeColors: themeColors || [], fonts: fonts || [], isActive: isActive ?? true })
      .returning();
    res.status(201).json(template);
  },
);

// PATCH /admin/templates/:templateId
router.patch(
  "/admin/templates/:templateId",
  requireAdmin,
  async (req, res): Promise<void> => {
    const raw = Array.isArray(req.params.templateId)
      ? req.params.templateId[0]
      : req.params.templateId;
    const id = parseInt(raw, 10);
    if (isNaN(id)) { res.status(400).json({ error: "Invalid ID" }); return; }

    const { subcategoryId, nameAl, nameEn, coverImageUrl, backCoverImageUrl, themeColors, fonts, isActive } = req.body;
    const patch: Record<string, unknown> = {};
    if (subcategoryId    !== undefined) patch.subcategoryId    = Number(subcategoryId);
    if (nameAl           !== undefined) patch.nameAl           = String(nameAl);
    if (nameEn           !== undefined) patch.nameEn           = String(nameEn);
    if (coverImageUrl    !== undefined) patch.coverImageUrl    = String(coverImageUrl);
    if (backCoverImageUrl !== undefined) patch.backCoverImageUrl = backCoverImageUrl ? String(backCoverImageUrl) : null;
    if (themeColors      !== undefined) patch.themeColors      = Array.isArray(themeColors) ? themeColors : [];
    if (fonts            !== undefined) patch.fonts            = Array.isArray(fonts) ? fonts : [];
    if (isActive         !== undefined) patch.isActive         = Boolean(isActive);
    if (Object.keys(patch).length === 0) { res.status(400).json({ error: "No valid fields" }); return; }

    const [template] = await db
      .update(templatesTable)
      .set(patch)
      .where(eq(templatesTable.id, id))
      .returning();
    if (!template) { res.status(404).json({ error: "Not found" }); return; }
    res.json(template);
  },
);

// DELETE /admin/templates/:templateId
router.delete(
  "/admin/templates/:templateId",
  requireAdmin,
  async (req, res): Promise<void> => {
    const raw = Array.isArray(req.params.templateId)
      ? req.params.templateId[0]
      : req.params.templateId;
    const id = parseInt(raw, 10);
    if (isNaN(id)) { res.status(400).json({ error: "Invalid ID" }); return; }
    await db.delete(templatesTable).where(eq(templatesTable.id, id));
    res.json({ success: true });
  },
);

// GET /admin/settings
router.get(
  "/admin/settings",
  requireAdmin,
  async (_req, res): Promise<void> => {
    const rows = await db.select().from(appSettingsTable);
    const map: Record<string, string> = {};
    for (const row of rows) map[row.key] = row.value;
    const hiddenDesignIds = parseJsonArray(map["hidden_design_ids"]).map(String);
    const designOverrides = parseJsonObject(map["design_overrides"]);
    const customDesigns = parseJsonArray(map["custom_designs"]);
    const designDisplay = parseJsonObject(map["design_display"]);
    const editorElements = parseEditorElements(parseJsonArray(map["editor_elements"]));
    const adminNotes = parseAdminNotes(map["admin_notes"]);

    res.json({
      whatsappNumber: map["whatsapp_number"] || "+355688755833",
      basePriceLek: parseInt(map["base_price_lek"] || "3000", 10),
      minPages: parseInt(map["min_pages"] || "30", 10),
      extraSpreadPriceLek: parseInt(map["extra_spread_price_lek"] || "200", 10),
      autoWiperRetention: (() => {
        const v = String(map["auto_wiper_retention"] || "off").toLowerCase();
        if (v === "7d" || v === "14d" || v === "30d") return v;
        return "off";
      })(),
      siteName: map["site_name"] || "Përgjithmonë",
      siteTaglineAl: map["site_tagline_al"] || "Kujtime që mbeten",
      siteTaglineEn: map["site_tagline_en"] || "Memories that last",
      maintenanceMode: map["maintenance_mode"] === "true",
      maintenanceMessageAl: map["maintenance_message_al"] || "Jemi duke bërë mirëmbajtje. Do të kthehemi së shpejti.",
      maintenanceMessageEn: map["maintenance_message_en"] || "We're performing maintenance. We'll be back soon.",
      bookCreationEnabled: map["book_creation_enabled"] !== "false",
      bookDisabledNoticeAl: map["book_disabled_notice_al"] || "Krijimi i albumeve është përkohësisht i ndalur.",
      bookDisabledNoticeEn: map["book_disabled_notice_en"] || "Book creation is temporarily unavailable.",
      hiddenDesignIds,
      designOverrides,
      customDesigns,
      designDisplay,
      editorElements,
      adminNotes,
      requireLoginForPdf: map["require_login_for_pdf"] === "true",
      pendingBooksLimitEnabled: map["pending_books_limit_enabled"] !== "false",
      pendingBooksLimit: parseInt(map["pending_books_limit"] || "10", 10),
      // Disk that holds uploads / wallpapers / category covers across deploys.
      persistentStorage: hasPersistentStorage(),
      dataRoot: resolveDataRoot(),
      ...readOfferBarSettings(map),
      ...readClaritySettings(map),
      ...readWebThemeSettings(map),
      ...readSecuritySettings(map),
    });
  },
);

// PATCH /admin/settings
/** Catalog settings must keep their shape, so a bad request cannot wipe them. */
const SETTING_JSON_SHAPES: Record<string, "array" | "object"> = {
  hiddenDesignIds: "array",
  customDesigns: "array",
  editorElements: "array",
  adminNotes: "array",
  designOverrides: "object",
  designDisplay: "object",
};

function matchesSettingShape(raw: unknown, shape: "array" | "object"): boolean {
  let v = raw;
  if (typeof v === "string") {
    try { v = JSON.parse(v); } catch { return false; }
  }
  if (shape === "array") return Array.isArray(v);
  return !!v && typeof v === "object" && !Array.isArray(v);
}

router.patch(
  "/admin/settings",
  requireAdmin,
  async (req, res): Promise<void> => {
    const keyMap: Record<string, string> = {
      whatsappNumber: "whatsapp_number",
      basePriceLek: "base_price_lek",
      minPages: "min_pages",
      extraSpreadPriceLek: "extra_spread_price_lek",
      autoWiperRetention: "auto_wiper_retention",
      siteName: "site_name",
      siteTaglineAl: "site_tagline_al",
      siteTaglineEn: "site_tagline_en",
      maintenanceMode: "maintenance_mode",
      maintenanceMessageAl: "maintenance_message_al",
      maintenanceMessageEn: "maintenance_message_en",
      bookCreationEnabled: "book_creation_enabled",
      bookDisabledNoticeAl: "book_disabled_notice_al",
      bookDisabledNoticeEn: "book_disabled_notice_en",
      hiddenDesignIds: "hidden_design_ids",
      designOverrides: "design_overrides",
      customDesigns: "custom_designs",
      designDisplay: "design_display",
      editorElements: "editor_elements",
      adminNotes: "admin_notes",
      requireLoginForPdf: "require_login_for_pdf",
      pendingBooksLimitEnabled: "pending_books_limit_enabled",
      pendingBooksLimit: "pending_books_limit",
      webTheme: "web_theme",
      ...OFFER_BAR_KEY_MAP,
      ...CLARITY_KEY_MAP,
      ...SECURITY_SETTINGS_KEY_MAP,
    };

    const writes: Array<{ key: string; value: string }> = [];
    for (const [jsKey, dbKey] of Object.entries(keyMap)) {
      if (isPageContentSettingKey(dbKey) || isPageContentSettingKey(jsKey)) continue;
      if (req.body[jsKey] !== undefined) {
        const raw = req.body[jsKey];
        const shape = SETTING_JSON_SHAPES[jsKey];
        if (shape && !matchesSettingShape(raw, shape)) {
          res.status(400).json({ error: `${jsKey} must be a JSON ${shape}` });
          return;
        }
        const offerValue = normalizeOfferBarWrite(jsKey, raw);
        const clarityValue = normalizeClarityWrite(jsKey, raw);
        let value: string;
        if (jsKey === "allowedUploadMimeTypes") {
          value = serializeAllowedUploadMimeTypes(raw);
        } else if (jsKey === "webTheme") {
          value = normalizeWebThemeWrite(raw);
        } else if (offerValue !== null) value = offerValue;
        else if (clarityValue !== null) value = clarityValue;
        else if (JSON_SETTING_JS_KEYS.has(jsKey)) {
          if (typeof raw === "string") {
            value = raw;
          } else {
            value = JSON.stringify(raw);
          }
        } else if (typeof raw === "string") value = raw;
        else if (Array.isArray(raw) || (raw && typeof raw === "object")) {
          // Unknown arrays/objects stay JSON. Comma-list keys must be handled above
          // so a later `.split(",")` cannot see `["image/jpeg"]`.
          value = JSON.stringify(raw);
        } else value = String(raw);

        // Soft QA limits for custom cover designs
        if (jsKey === "customDesigns") {
          let list: unknown[] = [];
          try { list = typeof raw === "string" ? JSON.parse(raw) : (Array.isArray(raw) ? raw : []); } catch {
            res.status(400).json({ error: "customDesigns must be a JSON array" });
            return;
          }
          if (list.length > 80) {
            res.status(400).json({ error: "Too many custom designs (max 80)" });
            return;
          }
          for (const item of list) {
            if (!item || typeof item !== "object") {
              res.status(400).json({ error: "Invalid custom design entry" });
              return;
            }
            const d = item as Record<string, unknown>;
            if (typeof d.id !== "string" || !d.id.startsWith("custom-")) {
              res.status(400).json({ error: "Custom design id must start with custom-" });
              return;
            }
            const front = Array.isArray(d.frontElements) ? d.frontElements : [];
            const back = Array.isArray(d.backElements) ? d.backElements : [];
            if (front.length > 80 || back.length > 80) {
              res.status(400).json({ error: "A cover can have at most 80 elements" });
              return;
            }
          }
          value = JSON.stringify(list);
        }

        if (jsKey === "autoWiperRetention") {
          const v = String(raw || "off").toLowerCase();
          value = v === "7d" || v === "14d" || v === "30d" ? v : "off";
        }

        if (jsKey === "editorElements") {
          let list: unknown[] = [];
          try {
            list = typeof raw === "string" ? JSON.parse(raw) : (Array.isArray(raw) ? raw : []);
          } catch {
            res.status(400).json({ error: "editorElements must be a JSON array" });
            return;
          }
          if (list.length > EDITOR_ELEMENTS_MAX) {
            res.status(400).json({ error: `Too many editor elements (max ${EDITOR_ELEMENTS_MAX})` });
            return;
          }
          value = JSON.stringify(parseEditorElements(list));
        }

        if (jsKey === "adminNotes") {
          let list: unknown[] = [];
          try {
            list = typeof raw === "string" ? JSON.parse(raw) : (Array.isArray(raw) ? raw : []);
          } catch {
            res.status(400).json({ error: "adminNotes must be a JSON array" });
            return;
          }
          if (list.length > 40) {
            res.status(400).json({ error: "Too many notes (max 40)" });
            return;
          }
          const normalized: AdminStickyNote[] = [];
          for (const item of list) {
            if (!item || typeof item !== "object") {
              res.status(400).json({ error: "Invalid note entry" });
              return;
            }
            const n = item as Record<string, unknown>;
            if (typeof n.id !== "string" || !n.id.trim()) {
              res.status(400).json({ error: "Each note needs an id" });
              return;
            }
            if (typeof n.text !== "string") {
              res.status(400).json({ error: "Each note needs text" });
              return;
            }
            const text = n.text.trim();
            if (!text) continue;
            if (text.length > 2000) {
              res.status(400).json({ error: "Note text too long (max 2000)" });
              return;
            }
            normalized.push({
              id: n.id.slice(0, 64),
              text,
              createdAt: typeof n.createdAt === "string" ? n.createdAt : new Date().toISOString(),
              ...(typeof n.updatedAt === "string" ? { updatedAt: n.updatedAt } : {}),
            });
          }
          value = JSON.stringify(normalized);
        }

        writes.push({ key: dbKey, value });
      }
    }
    await saveAdminSettings(writes);
    invalidateSecuritySettingsCache();
    invalidatePublicSettingsCache();

    const rows2 = await db.select().from(appSettingsTable);
    const map2: Record<string, string> = {};
    for (const row of rows2) map2[row.key] = row.value;
    const hiddenDesignIds2 = parseJsonArray(map2["hidden_design_ids"]).map(String);
    const designOverrides2 = parseJsonObject(map2["design_overrides"]);
    const customDesigns2 = parseJsonArray(map2["custom_designs"]);
    const designDisplay2 = parseJsonObject(map2["design_display"]);
    const editorElements2 = parseEditorElements(parseJsonArray(map2["editor_elements"]));
    const adminNotes2 = parseAdminNotes(map2["admin_notes"]);

    res.json({
      whatsappNumber: map2["whatsapp_number"] || "+355688755833",
      basePriceLek: parseInt(map2["base_price_lek"] || "3000", 10),
      minPages: parseInt(map2["min_pages"] || "30", 10),
      extraSpreadPriceLek: parseInt(map2["extra_spread_price_lek"] || "200", 10),
      autoWiperRetention: (() => {
        const v = String(map2["auto_wiper_retention"] || "off").toLowerCase();
        if (v === "7d" || v === "14d" || v === "30d") return v;
        return "off";
      })(),
      siteName: map2["site_name"] || "Përgjithmonë",
      siteTaglineAl: map2["site_tagline_al"] || "Kujtime që mbeten",
      siteTaglineEn: map2["site_tagline_en"] || "Memories that last",
      maintenanceMode: map2["maintenance_mode"] === "true",
      maintenanceMessageAl: map2["maintenance_message_al"] || "Jemi duke bërë mirëmbajtje. Do të kthehemi së shpejti.",
      maintenanceMessageEn: map2["maintenance_message_en"] || "We're performing maintenance. We'll be back soon.",
      bookCreationEnabled: map2["book_creation_enabled"] !== "false",
      bookDisabledNoticeAl: map2["book_disabled_notice_al"] || "Krijimi i albumeve është përkohësisht i ndalur.",
      bookDisabledNoticeEn: map2["book_disabled_notice_en"] || "Book creation is temporarily unavailable.",
      hiddenDesignIds: hiddenDesignIds2,
      designOverrides: designOverrides2,
      customDesigns: customDesigns2,
      designDisplay: designDisplay2,
      persistentStorage: hasPersistentStorage(),
      dataRoot: resolveDataRoot(),
      editorElements: editorElements2,
      adminNotes: adminNotes2,
      requireLoginForPdf: map2["require_login_for_pdf"] === "true",
      pendingBooksLimitEnabled: map2["pending_books_limit_enabled"] !== "false",
      pendingBooksLimit: parseInt(map2["pending_books_limit"] || "10", 10),
      ...readOfferBarSettings(map2),
      ...readClaritySettings(map2),
      ...readWebThemeSettings(map2),
      ...readSecuritySettings(map2),
    });

    // Settings are cached in-process by the projects route (5 min TTL) —
    // drop it immediately so a lowered/raised/toggled limit takes effect
    // on the very next book-creation request instead of up to 5 min later.
    invalidatePendingBooksLimitCache();
  },
);

// ── IP blocklist ─────────────────────────────────────────────────────────
// GET /admin/ip-blocklist
router.get(
  "/admin/ip-blocklist",
  requireAdmin,
  async (_req, res): Promise<void> => {
    const entries = await db
      .select()
      .from(ipBlocklistTable)
      .orderBy(desc(ipBlocklistTable.createdAt));
    res.json(entries);
  },
);

// POST /admin/ip-blocklist
router.post(
  "/admin/ip-blocklist",
  requireAdmin,
  async (req, res): Promise<void> => {
    const { ip, reason } = req.body;
    if (!ip || typeof ip !== "string") {
      res.status(400).json({ error: "ip is required" });
      return;
    }
    const [entry] = await db
      .insert(ipBlocklistTable)
      .values({ ip: ip.trim(), reason: reason || null })
      .returning();
    invalidateIpBlocklistCache();
    res.status(201).json(entry);
  },
);

// DELETE /admin/ip-blocklist/:id
router.delete(
  "/admin/ip-blocklist/:id",
  requireAdmin,
  async (req, res): Promise<void> => {
    const id = parseInt(req.params.id as string, 10);
    if (isNaN(id)) {
      res.status(400).json({ error: "Invalid ID" });
      return;
    }
    const [deleted] = await db
      .delete(ipBlocklistTable)
      .where(eq(ipBlocklistTable.id, id))
      .returning({ id: ipBlocklistTable.id });
    invalidateIpBlocklistCache();
    if (!deleted) {
      res.status(404).json({ error: "Entry not found" });
      return;
    }
    res.json({ success: true });
  },
);

// ── Security visibility ───────────────────────────────────────────────────
// GET /admin/security/events — recent 429 (rate-limited) and blocked-IP hits,
// so the site owner can see abuse attempts without a dedicated events table.
router.get(
  "/admin/security/events",
  requireAdmin,
  async (_req, res): Promise<void> => {
    const events = await db
      .select({
        id: siteAnalyticsTable.id,
        ip: siteAnalyticsTable.ip,
        path: siteAnalyticsTable.path,
        event: siteAnalyticsTable.event,
        createdAt: siteAnalyticsTable.createdAt,
      })
      .from(siteAnalyticsTable)
      .where(inArray(siteAnalyticsTable.event, ["rate_limited", "blocked_ip"]))
      .orderBy(desc(siteAnalyticsTable.createdAt))
      .limit(100);
    res.json(events);
  },
);

// GET /admin/layouts
router.get(
  "/admin/layouts",
  requireAdmin,
  async (_req, res): Promise<void> => {
    const layouts = await db.select().from(layoutsTable);
    res.json(layouts);
  },
);

// POST /admin/layouts
router.post(
  "/admin/layouts",
  requireAdmin,
  async (req, res): Promise<void> => {
    const { slug, nameAl, nameEn, gridDefinitionJson, previewIcon, isActive } = req.body;
    if (!slug || !nameAl || !nameEn || !gridDefinitionJson) {
      res.status(400).json({ error: "slug, nameAl, nameEn, gridDefinitionJson required" });
      return;
    }
    const [layout] = await db
      .insert(layoutsTable)
      .values({ slug, nameAl, nameEn, gridDefinitionJson, previewIcon, isActive: isActive ?? true })
      .returning();
    invalidatePublicLayoutsCache();
    res.status(201).json(layout);
  },
);

// PATCH /admin/layouts/:layoutId
router.patch(
  "/admin/layouts/:layoutId",
  requireAdmin,
  async (req, res): Promise<void> => {
    const raw = Array.isArray(req.params.layoutId)
      ? req.params.layoutId[0]
      : req.params.layoutId;
    const id = parseInt(raw, 10);
    if (isNaN(id)) { res.status(400).json({ error: "Invalid ID" }); return; }
    const [layout] = await db
      .update(layoutsTable)
      .set(req.body)
      .where(eq(layoutsTable.id, id))
      .returning();
    if (!layout) { res.status(404).json({ error: "Not found" }); return; }
    invalidatePublicLayoutsCache();
    res.json(layout);
  },
);

// DELETE /admin/layouts/:layoutId
router.delete(
  "/admin/layouts/:layoutId",
  requireAdmin,
  async (req, res): Promise<void> => {
    const raw = Array.isArray(req.params.layoutId)
      ? req.params.layoutId[0]
      : req.params.layoutId;
    const id = parseInt(raw, 10);
    if (isNaN(id)) { res.status(400).json({ error: "Invalid ID" }); return; }
    await db.delete(layoutsTable).where(eq(layoutsTable.id, id));
    invalidatePublicLayoutsCache();
    res.json({ success: true });
  },
);

// GET /admin/book-sizes
router.get(
  "/admin/book-sizes",
  requireAdmin,
  async (_req, res): Promise<void> => {
    const sizes = await db.select().from(bookSizesTable);
    res.json(
      sizes.map((s) => ({
        ...s,
        widthCm: parseFloat(s.widthCm as string),
        heightCm: parseFloat(s.heightCm as string),
      })),
    );
  },
);

// POST /admin/book-sizes
router.post(
  "/admin/book-sizes",
  requireAdmin,
  async (req, res): Promise<void> => {
    const { widthCm, heightCm, label, priceBase, minPages, pricePerExtraSpread, isActive } = req.body;
    if (!widthCm || !heightCm || !label || !priceBase) {
      res.status(400).json({ error: "widthCm, heightCm, label, priceBase required" });
      return;
    }
    const [size] = await db
      .insert(bookSizesTable)
      .values({ widthCm: String(widthCm), heightCm: String(heightCm), label, priceBase, minPages: minPages ?? 30, pricePerExtraSpread: pricePerExtraSpread ?? 200, isActive: isActive ?? true })
      .returning();
    res.status(201).json({ ...size, widthCm: parseFloat(size.widthCm as string), heightCm: parseFloat(size.heightCm as string) });
  },
);

// PATCH /admin/book-sizes/:sizeId
router.patch(
  "/admin/book-sizes/:sizeId",
  requireAdmin,
  async (req, res): Promise<void> => {
    const raw = Array.isArray(req.params.sizeId)
      ? req.params.sizeId[0]
      : req.params.sizeId;
    const id = parseInt(raw, 10);
    if (isNaN(id)) { res.status(400).json({ error: "Invalid ID" }); return; }
    const updates = { ...req.body };
    if (updates.widthCm) updates.widthCm = String(updates.widthCm);
    if (updates.heightCm) updates.heightCm = String(updates.heightCm);
    const [size] = await db
      .update(bookSizesTable)
      .set(updates)
      .where(eq(bookSizesTable.id, id))
      .returning();
    if (!size) { res.status(404).json({ error: "Not found" }); return; }
    res.json({ ...size, widthCm: parseFloat(size.widthCm as string), heightCm: parseFloat(size.heightCm as string) });
  },
);

// DELETE /admin/book-sizes/:sizeId
router.delete(
  "/admin/book-sizes/:sizeId",
  requireAdmin,
  async (req, res): Promise<void> => {
    const raw = Array.isArray(req.params.sizeId)
      ? req.params.sizeId[0]
      : req.params.sizeId;
    const id = parseInt(raw, 10);
    if (isNaN(id)) { res.status(400).json({ error: "Invalid ID" }); return; }
    await db.delete(bookSizesTable).where(eq(bookSizesTable.id, id));
    res.json({ success: true });
  },
);

// GET /admin/projects
router.get(
  "/admin/projects",
  requireAdmin,
  async (req, res): Promise<void> => {
    const page = parseInt((req.query.page as string) || "1", 10);
    const limit = parseInt((req.query.limit as string) || "20", 10);
    const offset = (page - 1) * limit;

    // Join user + book size in the single listing query instead of looking
    // each one up per row — the previous version returned bare projects and
    // left any consumer wanting the owner's name/book size to N+1-query it.
    const [projects, [total]] = await Promise.all([
      db
        .select({
          id: projectsTable.id,
          userId: projectsTable.userId,
          templateId: projectsTable.templateId,
          bookSizeId: projectsTable.bookSizeId,
          title: projectsTable.title,
          status: projectsTable.status,
          pdfUrl: projectsTable.pdfUrl,
          printAssetsWipedAt: projectsTable.printAssetsWipedAt,
          shareToken: projectsTable.shareToken,
          pageCount: projectsTable.pageCount,
          totalPriceLek: projectsTable.totalPriceLek,
          createdAt: projectsTable.createdAt,
          updatedAt: projectsTable.updatedAt,
          userName: usersTable.name,
          userEmail: usersTable.email,
          bookSizeLabel: bookSizesTable.label,
        })
        .from(projectsTable)
        .innerJoin(usersTable, eq(projectsTable.userId, usersTable.id))
        .leftJoin(bookSizesTable, eq(projectsTable.bookSizeId, bookSizesTable.id))
        .where(notHiddenUser)
        .limit(limit)
        .offset(offset)
        .orderBy(desc(projectsTable.createdAt)),
      db.select({ count: count() })
        .from(projectsTable)
        .innerJoin(usersTable, eq(projectsTable.userId, usersTable.id))
        .where(notHiddenUser),
    ]);

    res.json({ data: projects, total: total.count, page, limit });
  },
);

attachAdminMarketingPageRoutes(router);

export default router;
