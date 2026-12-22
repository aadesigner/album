import { Router, type IRouter, type Response } from "express";
import { db } from "@workspace/db-tsconfig";
import {
  ordersTable,
  projectsTable,
  projectPagesTable,
  bookSizesTable,
  appSettingsTable,
} from "@workspace/db-tsconfig";
import { eq, ne, and, gte, desc, count } from "drizzle-orm";
import { requireAuth } from "../lib/auth";
import { queueProjectPdfGeneration } from "../lib/generateProjectPdf";
import { logger } from "../lib/logger";
import { getSecuritySettings } from "../lib/securitySettings";
import { findEmptyInnerPageNumbers } from "../lib/projectEditGuard";
import { invalidateAdminStatsCache } from "../lib/adminStatsCache";
import { buildWhatsAppOrderMessage, buildWhatsAppSendUrl } from "../lib/whatsappLink";
import { albumPriceBreakdown } from "../lib/albumPricing";

const router: IRouter = Router();

/**
 * Includes the existing order id, so a customer whose first reply got lost can
 * still continue to WhatsApp instead of being stuck.
 */
async function sendAlreadyOrdered(
  res: Response,
  projectId: number,
  userId: number,
): Promise<void> {
  const [existing] = await db
    .select({ id: ordersTable.id })
    .from(ordersTable)
    .where(and(eq(ordersTable.projectId, projectId), eq(ordersTable.userId, userId)))
    .orderBy(desc(ordersTable.id))
    .limit(1);
  res.status(403).json({
    error: "This album has already been ordered.",
    code: "ALREADY_ORDERED",
    orderId: existing?.id ?? null,
  });
}

// GET /orders
router.get("/orders", requireAuth, async (req, res): Promise<void> => {
  const orders = await db
    .select()
    .from(ordersTable)
    .where(eq(ordersTable.userId, req.user!.id));
  res.json(orders);
});

// POST /orders
router.post("/orders", requireAuth, async (req, res): Promise<void> => {
  const { projectId, notes } = req.body;
  if (!projectId) {
    res.status(400).json({ error: "projectId is required" });
    return;
  }

  if (req.user!.role !== "admin" && (req.user as any).booksDisabled) {
    res.status(403).json({
      error: "Ordering is disabled for your account. Please contact support.",
      code: "BOOKS_DISABLED",
    });
    return;
  }

  // Daily order cap is for customers only — admins testing checkout freely.
  if (req.user!.role !== "admin") {
    const capSettings = await getSecuritySettings();
    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);
    const [{ count: ordersToday }] = await db
      .select({ count: count() })
      .from(ordersTable)
      .where(and(eq(ordersTable.userId, req.user!.id), gte(ordersTable.createdAt, todayStart)));
    if (ordersToday >= capSettings.maxOrdersPerDay) {
      res.status(403).json({
        error: `You've reached the maximum of ${capSettings.maxOrdersPerDay} orders per day. Please try again tomorrow.`,
      });
      return;
    }
  }

  const [project] = await db
    .select()
    .from(projectsTable)
    .where(
      and(
        eq(projectsTable.id, projectId),
        eq(projectsTable.userId, req.user!.id),
      ),
    )
    .limit(1);

  if (!project) {
    res.status(404).json({ error: "Project not found" });
    return;
  }

  if (project.status === "ordered") {
    await sendAlreadyOrdered(res, projectId, req.user!.id);
    return;
  }

  const emptyPages = await findEmptyInnerPageNumbers(projectId);
  if (emptyPages.length > 0) {
    const lang = String(req.query.lang || req.body?.lang || "").toLowerCase();
    const sq = lang === "sq" || lang.startsWith("sq");
    res.status(400).json({
      error: sq
        ? emptyPages.length === 1
          ? `Faqja ${emptyPages[0]} është ende bosh. Shto foto ose tekst përpara se të porosisësh.`
          : `Faqet ${emptyPages.join(", ")} janë ende bosh. Shto foto ose tekst përpara se të porosisësh.`
        : emptyPages.length === 1
          ? `Page ${emptyPages[0]} is still empty. Add a photo or text before ordering.`
          : `Pages ${emptyPages.join(", ")} are still empty. Add photos or text before ordering.`,
      emptyPages,
    });
    return;
  }

  // Fresh total from current inner pages × book-size rates (never trust a stale
  // totalPriceLek left over from before the client added pages).
  const settingsRows = await db.select().from(appSettingsTable);
  const settingsMap: Record<string, string> = {};
  for (const row of settingsRows) settingsMap[row.key] = row.value;
  const fallbackPrice = parseInt(settingsMap["base_price_lek"] || "3000", 10);
  const fallbackMin = parseInt(settingsMap["min_pages"] || "30", 10);
  const fallbackExtra = parseInt(settingsMap["extra_spread_price_lek"] || "50", 10);

  const [{ value: innerRaw }] = await db
    .select({ value: count() })
    .from(projectPagesTable)
    .where(
      and(
        eq(projectPagesTable.projectId, projectId),
        eq(projectPagesTable.pageType, "inner"),
      ),
    );
  const innerCount = Number(innerRaw) || Number(project.pageCount) || fallbackMin;

  const [bookSize] = await db
    .select()
    .from(bookSizesTable)
    .where(eq(bookSizesTable.id, project.bookSizeId))
    .limit(1);

  const breakdown = albumPriceBreakdown(
    innerCount,
    bookSize?.priceBase || fallbackPrice,
    bookSize?.minPages || fallbackMin,
    bookSize?.pricePerExtraSpread || fallbackExtra,
  );
  const priceLek = Math.max(
    0,
    breakdown.totalPriceLek || Number(project.totalPriceLek) || fallbackPrice,
  );

  const order = await db.transaction(async (tx) => {
    // Claim the album first: of two simultaneous submits, only one gets a row.
    const claimed = await tx
      .update(projectsTable)
      .set({
        status: "ordered",
        pageCount: innerCount,
        totalPriceLek: priceLek,
      })
      .where(
        and(eq(projectsTable.id, projectId), ne(projectsTable.status, "ordered")),
      )
      .returning({ id: projectsTable.id });
    if (claimed.length === 0) return null;

    const [ord] = await tx
      .insert(ordersTable)
      .values({
        userId: req.user!.id,
        projectId,
        priceLek,
        notes: notes || null,
      })
      .returning();

    return ord;
  });

  if (!order) {
    await sendAlreadyOrdered(res, projectId, req.user!.id);
    return;
  }

  // Kick off the real print-ready PDF now that the order exists — the admin
  // panel and this route both read the same project.pdfUrl once it's ready.
  queueProjectPdfGeneration(projectId).catch((err) =>
    logger.error({ err, projectId, orderId: order.id }, "Failed to queue PDF generation for order"),
  );

  invalidateAdminStatsCache();
  res.status(201).json(order);
});

// GET /orders/:orderId
router.get("/orders/:orderId", requireAuth, async (req, res): Promise<void> => {
  const raw = Array.isArray(req.params.orderId)
    ? req.params.orderId[0]
    : req.params.orderId;
  const orderId = parseInt(raw, 10);
  if (isNaN(orderId)) {
    res.status(400).json({ error: "Invalid order ID" });
    return;
  }

  const [order] = await db
    .select()
    .from(ordersTable)
    .where(
      and(eq(ordersTable.id, orderId), eq(ordersTable.userId, req.user!.id)),
    )
    .limit(1);

  if (!order) {
    res.status(404).json({ error: "Order not found" });
    return;
  }

  res.json(order);
});

// GET /orders/:orderId/whatsapp
router.get(
  "/orders/:orderId/whatsapp",
  requireAuth,
  async (req, res): Promise<void> => {
    const raw = Array.isArray(req.params.orderId)
      ? req.params.orderId[0]
      : req.params.orderId;
    const orderId = parseInt(raw, 10);
    if (isNaN(orderId)) {
      res.status(400).json({ error: "Invalid order ID" });
      return;
    }

    const [order] = await db
      .select()
      .from(ordersTable)
      .where(
        and(eq(ordersTable.id, orderId), eq(ordersTable.userId, req.user!.id)),
      )
      .limit(1);

    if (!order) {
      res.status(404).json({ error: "Order not found" });
      return;
    }

    const rows = await db.select().from(appSettingsTable);
    const map: Record<string, string> = {};
    for (const row of rows) map[row.key] = row.value;
    const whatsappNumber = map["whatsapp_number"] || "+355688755833";

    const acceptLang = req.headers["accept-language"] || "";
    const isAlbanian =
      acceptLang.toLowerCase().startsWith("sq")
      || req.query.lang === "sq";

    const [project] = await db
      .select({
        title: projectsTable.title,
        pageCount: projectsTable.pageCount,
        totalPriceLek: projectsTable.totalPriceLek,
      })
      .from(projectsTable)
      .where(eq(projectsTable.id, order.projectId))
      .limit(1);

    const message = buildWhatsAppOrderMessage({
      orderId: order.id,
      lang: isAlbanian ? "sq" : "en",
      albumTitle: project?.title,
      pageCount: project?.pageCount ?? null,
      priceLek: order.priceLek ?? project?.totalPriceLek ?? null,
    });

    let url: string;
    try {
      url = buildWhatsAppSendUrl(whatsappNumber, message);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Invalid WhatsApp number";
      logger.error({ err, orderId }, "WhatsApp link build failed");
      res.status(500).json({
        error: msg.startsWith("INVALID_WHATSAPP_NUMBER")
          ? "Studio WhatsApp number is not configured correctly. Please contact support."
          : "Could not create WhatsApp link",
      });
      return;
    }

    res.json({ url, message });
  },
);

export default router;
