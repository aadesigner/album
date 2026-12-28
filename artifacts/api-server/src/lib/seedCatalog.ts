import { db } from "@workspace/db-tsconfig";
import {
  categoriesTable,
  subcategoriesTable,
  bookSizesTable,
  appSettingsTable,
  layoutsTable,
  templatesTable,
} from "@workspace/db-tsconfig";
import { sql } from "drizzle-orm";
import { logger } from "./logger";
import { BUILTIN_LAYOUTS, RETIRED_LAYOUT_SLUGS } from "./builtinLayouts";

/** Default catalog so a fresh Railway/Postgres deploy can show Create Album. */
const DEFAULT_CATEGORIES = [
  { slug: "dasme", nameAl: "Dasmë", nameEn: "Wedding", iconEmoji: "💍", sortOrder: 1 },
  { slug: "udhetime", nameAl: "Udhëtime", nameEn: "Travel", iconEmoji: "✈️", sortOrder: 2 },
  { slug: "familje", nameAl: "Familje", nameEn: "Family", iconEmoji: "👨‍👩‍👧‍👦", sortOrder: 3 },
  { slug: "ditelindje", nameAl: "Ditëlindje", nameEn: "Birthday", iconEmoji: "🎂", sortOrder: 4 },
  { slug: "miqesi", nameAl: "Miqësi & Festa", nameEn: "Friendship & Celebrations", iconEmoji: "🤝", sortOrder: 5 },
] as const;

const DEFAULT_SUBCATEGORIES: Array<{
  categorySlug: string;
  slug: string;
  nameAl: string;
  nameEn: string;
  sortOrder: number;
}> = [
  { categorySlug: "udhetime", slug: "paris", nameAl: "Paris", nameEn: "Paris", sortOrder: 1 },
  { categorySlug: "udhetime", slug: "rom", nameAl: "Romë", nameEn: "Rome", sortOrder: 2 },
  { categorySlug: "udhetime", slug: "londres", nameAl: "Londër", nameEn: "London", sortOrder: 3 },
  { categorySlug: "udhetime", slug: "tokio", nameAl: "Tokio", nameEn: "Tokyo", sortOrder: 4 },
  { categorySlug: "udhetime", slug: "plazh", nameAl: "Plazh", nameEn: "Beach", sortOrder: 5 },
  { categorySlug: "dasme", slug: "klasik", nameAl: "Klasik", nameEn: "Classic", sortOrder: 1 },
  { categorySlug: "dasme", slug: "romantik", nameAl: "Romantik", nameEn: "Romantic", sortOrder: 2 },
  { categorySlug: "dasme", slug: "floral", nameAl: "Floral", nameEn: "Floral", sortOrder: 3 },
  { categorySlug: "ditelindje", slug: "femije", nameAl: "Fëmijë", nameEn: "Kids", sortOrder: 1 },
  { categorySlug: "ditelindje", slug: "i-rritur", nameAl: "I rritur", nameEn: "Adult", sortOrder: 2 },
  { categorySlug: "familje", slug: "verore", nameAl: "Verore", nameEn: "Summer", sortOrder: 1 },
  { categorySlug: "familje", slug: "dimrore", nameAl: "Dimërore", nameEn: "Winter", sortOrder: 2 },
  { categorySlug: "miqesi", slug: "aventure", nameAl: "Aventurë", nameEn: "Adventure", sortOrder: 1 },
  { categorySlug: "miqesi", slug: "krishtlindje", nameAl: "Krishtlindje", nameEn: "Christmas", sortOrder: 1 },
];

const DEFAULT_BOOK_SIZES = [
  {
    widthCm: "21.00",
    heightCm: "21.00",
    label: "Katror",
    priceBase: 3000,
    pricePerExtraSpread: 50,
    minPages: 30,
  },
  {
    widthCm: "21.00",
    heightCm: "28.00",
    label: "Portret",
    priceBase: 3500,
    pricePerExtraSpread: 75,
    minPages: 30,
  },
] as const;

const DEFAULT_SETTINGS: Array<{ key: string; value: string }> = [
  { key: "whatsapp_number", value: "+355688755833" },
  { key: "base_price_lek", value: "3000" },
  { key: "book_creation_enabled", value: "true" },
  { key: "offer_bar_enabled", value: "true" },
  { key: "offer_bar_text_al", value: "Çmime më të lira se më parë — oferto speciale për albumin tuaj." },
  { key: "offer_bar_text_en", value: "Cheaper prices than before — a special offer on your album." },
  { key: "offer_bar_button_al", value: "Fillo tani" },
  { key: "offer_bar_button_en", value: "Start now" },
  { key: "offer_bar_href", value: "/krijo" },
  { key: "offer_bar_bg", value: "#8C3A2E" },
  { key: "offer_bar_text_color", value: "#FFF8F2" },
  { key: "offer_bar_button_bg", value: "#FFFFFF" },
  { key: "offer_bar_button_text", value: "#8C3A2E" },
  { key: "clarity_enabled", value: "false" },
  { key: "clarity_project_id", value: "" },
  { key: "auto_wiper_retention", value: "off" },
  { key: "rate_limit_general_max", value: "8000" },
  { key: "rate_limit_auth_max", value: "120" },
  { key: "rate_limit_analytics_max", value: "400" },
  { key: "rate_limit_uploads_max", value: "180" },
  { key: "login_lockout_threshold", value: "10" },
  { key: "login_lockout_minutes", value: "5" },
  { key: "max_albums_per_user", value: "50" },
  { key: "max_photos_per_album", value: "500" },
  { key: "max_orders_per_day", value: "15" },
  // Cost: 6 parallel 300 DPI albums blew Railway CPU/RAM. Cap at 2; admin can raise.
  { key: "max_concurrent_pdf_generations", value: "2" },
  { key: "max_upload_file_size_mb", value: "25" },
  { key: "pending_books_limit", value: "10" },
  // Older builds run one-time catalog rewrites unless these flags exist.
  { key: "merged_miqesi_festash_v1", value: "{}" },
  { key: "retired_layouts_seed_v1", value: "[]" },
  { key: "book_size_extra_page_prices_v1", value: "{}" },
];

/**
 * Fill a brand-new database with the default catalog. An existing site is
 * left exactly as the admin saved it.
 */
export async function seedCatalog(): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(72419031)`);
    const { rows } = await tx.execute<{ used: boolean }>(sql`
      SELECT EXISTS (SELECT 1 FROM ${appSettingsTable})
        OR EXISTS (SELECT 1 FROM ${categoriesTable})
        OR EXISTS (SELECT 1 FROM ${bookSizesTable})
        OR EXISTS (SELECT 1 FROM ${layoutsTable})
        OR EXISTS (SELECT 1 FROM ${templatesTable}) AS used`);
    if (rows[0]?.used !== false) return;

    const inserted = await tx
      .insert(categoriesTable)
      .values(DEFAULT_CATEGORIES.map((c) => ({ ...c, isActive: true })))
      .returning({ id: categoriesTable.id, slug: categoriesTable.slug });
    const bySlug = new Map(inserted.map((c) => [c.slug, c.id]));
    const subRows = DEFAULT_SUBCATEGORIES.flatMap((s) => {
      const categoryId = bySlug.get(s.categorySlug);
      if (!categoryId) return [];
      return [{
        categoryId,
        slug: s.slug,
        nameAl: s.nameAl,
        nameEn: s.nameEn,
        sortOrder: s.sortOrder,
        isActive: true,
      }];
    });
    await tx.insert(subcategoriesTable).values(subRows);
    await tx.insert(bookSizesTable).values(DEFAULT_BOOK_SIZES.map((s) => ({ ...s, isActive: true })));
    await tx.insert(appSettingsTable).values(DEFAULT_SETTINGS);
    const retired = new Set<string>(RETIRED_LAYOUT_SLUGS);
    await tx.insert(layoutsTable).values(BUILTIN_LAYOUTS.map((l) => ({
      slug: l.slug,
      nameAl: l.nameAl,
      nameEn: l.nameEn,
      previewIcon: l.previewIcon,
      gridDefinitionJson: JSON.stringify({ cells: l.cells, category: l.category }),
      isActive: !retired.has(l.slug),
    })));
    logger.info(
      { categories: inserted.length, subcategories: subRows.length, layouts: BUILTIN_LAYOUTS.length },
      "Seeded default catalog",
    );
  });
}

