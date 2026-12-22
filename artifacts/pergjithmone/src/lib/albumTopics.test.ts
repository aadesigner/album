import { describe, expect, it } from "vitest";
import { generateAlbum } from "./albumGenerator";
import { resolveTopic } from "./albumTopics";
import type { EditorElement } from "./designs";

const PHOTOS = Array.from({ length: 34 }, (_, i) => `https://cdn.example/p${i}.jpg`);
const SIZE = { widthCm: 21, heightCm: 28 };
const texts = (page: EditorElement[]) =>
  page.filter((e) => e.type === "text").map((e) => String(e.text));
const photosOf = (page: EditorElement[]) => page.filter((e) => e.type === "image" && e.src);

describe("resolveTopic", () => {
  it("uses the right Albanian case for known places", () => {
    const all = resolveTopic("Lefkada", "sq", "Travel")!.narratives
      .map((n) => `${n.headline} ${n.body}`).join(" ");
    expect(all).toContain("Porto Katsiki");
    expect(all).toContain("Në Lefkadë");
    expect(all).toContain("nga Lefkada");
    expect(all).not.toMatch(/\b(në|i|e) Lefkada\b/);
  });

  it("recognises inflected and longer input", () => {
    const topic = resolveTopic("Pushime në Lefkadë 2026", "sq", "Travel")!;
    expect(topic.title).toBe("Pushime në Lefkadë 2026");
    expect(topic.narratives[0].headline).toBe("Porto Katsiki");
  });

  it("matches whole words only", () => {
    expect(resolveTopic("Detaje", "sq", "Travel")!.vibe).toBeNull();
    expect(resolveTopic("Malli", "sq", "Travel")!.vibe).toBeNull();
  });

  it("does not mistake first names for places", () => {
    expect(resolveTopic("Valbona dhe Arben", "sq", "Wedding")!.vibe).toBeNull();
    expect(resolveTopic("Dasma në Berat", "sq", "Wedding")!.vibe).toBe("city");
    expect(resolveTopic("Valbona", "sq", "Travel")!.vibe).toBe("mountain");
  });

  it("treats looks as looks, not titles", () => {
    expect(resolveTopic("Klasik", "sq", "Wedding")!.title).toBeUndefined();
    expect(resolveTopic("Verore", "sq", "Baby & Family")!.title).toBe("Vera jonë");
  });

  it("never declines unknown names inside a sentence", () => {
    const topic = resolveTopic("Zanzibar", "sq", "Travel")!;
    expect(topic.title).toBe("Zanzibar");
    expect(topic.narratives.map((n) => n.body).join(" ")).not.toContain("Zanzibar");
  });
});

describe("generateAlbum with a topic", () => {
  it("writes the topic on the cover and leads with its text", () => {
    for (let i = 0; i < 10; i++) {
      const album = generateAlbum("Travel", PHOTOS, 30, "sq", SIZE, null, { topic: "Lefkada" });
      expect(texts(album.frontCover).join(" ").toLowerCase()).toContain("lefkada");
      expect(["paris-pink", "barcelona-red"]).not.toContain(album.meta.frontDesignId);
      const stories = album.innerPages.filter((p) => photosOf(p).length === 0);
      expect(texts(stories[0])).toContain("Porto Katsiki");
    }
  });

  it("uses the matching cover design", () => {
    const front = (cat: string, topic: string) =>
      generateAlbum(cat, PHOTOS, 12, "sq", SIZE, null, { topic }).meta.frontDesignId;
    expect(front("Travel", "Paris")).toBe("paris-pink");
    expect(front("Travel", "Romë")).toBe("rome");
    expect(front("Friendship", "Ditëlindje")).toBe("birthday-bloom");
  });

  it("uses every photo once and fills every page", () => {
    for (const topic of ["Lefkada", "Paris", "Klasik", ""]) {
      const album = generateAlbum("Travel", PHOTOS, 30, "sq", SIZE, null, { topic });
      const used = album.innerPages.flatMap(photosOf).map((e) => e.src);
      expect(new Set(used).size).toBe(used.length);
      expect(used.length).toBeGreaterThanOrEqual(32);
      for (const page of album.innerPages) {
        expect(photosOf(page).length + texts(page).length).toBeGreaterThan(0);
      }
    }
  });

  it("crops less when photo shapes are known", () => {
    const aspects = new Map(PHOTOS.map((p, i) => [p, i % 3 === 0 ? 0.75 : 1.5]));
    const crop = (withShapes: boolean) => {
      let total = 0;
      for (let i = 0; i < 20; i++) {
        const album = generateAlbum("Travel", PHOTOS, 18, "sq", SIZE, null, {
          topic: "Lefkada", aspects: withShapes ? aspects : undefined,
        });
        for (const e of album.innerPages.flatMap(photosOf)) {
          total += Math.abs(Math.log(e.w / e.h / aspects.get(e.src!)!));
        }
      }
      return total;
    };
    expect(crop(true)).toBeLessThan(crop(false) * 0.85);
  });
});
