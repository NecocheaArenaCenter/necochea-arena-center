import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

function readSource(relative: string) {
  return readFileSync(fileURLToPath(new URL(`../${relative}`, import.meta.url)), "utf8");
}

describe("F36 removes the public Juegos favorites carousel", () => {
  it("has no top-5 favorites rail in the public game catalog", () => {
    const catalog = readSource("app/game-catalog.tsx");
    expect(catalog.includes("Los cinco juegos con más favoritos")).toBe(false);
    expect(catalog.includes("DESLIZÁ PARA VER MÁS")).toBe(false);
    expect(catalog.includes("rail-hint")).toBe(false);
    expect(catalog.includes("popularGames")).toBe(false);
  });

  it("renders the platform notice before the platform catalog anchor", () => {
    const catalog = readSource("app/game-catalog.tsx");
    const notice = catalog.indexOf("game-platform-notice");
    const anchor = catalog.indexOf('id="catalogo"');
    expect(notice).toBeGreaterThan(-1);
    expect(anchor).toBeGreaterThan(notice);
    expect(catalog.indexOf('className="platform-catalog"')).toBeGreaterThan(notice);
  });

  it("keeps favorites in game cards and the detail dialog", () => {
    const catalog = readSource("app/game-catalog.tsx");
    expect(catalog.includes("GameFavoriteButton")).toBe(true);
    expect(catalog.includes("favoriteCounts")).toBe(true);
    expect(catalog.includes("favoriteProfileId")).toBe(true);
    expect(catalog.includes("GameDetailDialog")).toBe(true);
  });

  it("keeps the catalog invite after GameCatalog and the hero scroll cue", () => {
    const page = readSource("app/page.tsx");
    const catalog = page.indexOf("<GameCatalog");
    const invite = page.indexOf('className="game-catalog-invite"');
    expect(catalog).toBeGreaterThan(-1);
    expect(invite).toBeGreaterThan(catalog);
    expect(page.includes("DESLIZÁ PARA EXPLORAR")).toBe(true);
  });

  it("drops rail-hint styles while keeping catalog and hero styles", () => {
    const css = readSource("app/globals.css");
    expect(css.includes(".rail-hint")).toBe(false);
    expect(css.includes(".games-rail")).toBe(true);
    expect(css.includes(".game-platform-notice")).toBe(true);
    expect(css.includes(".game-catalog-invite")).toBe(true);
    expect(css.includes(".hero__bottom i")).toBe(true);
    const anchorRules = css.match(/#catalogo \{/g) ?? [];
    expect(anchorRules.length).toBeGreaterThanOrEqual(2);
  });

  it("leaves the user-account favorites carousel untouched", () => {
    const panel = readSource("app/cuenta/account-panel.tsx");
    expect(panel.includes("favorites={userArea.favorites}")).toBe(true);

    const profile = readSource("app/cuenta/account-profile.tsx");
    expect(profile.includes('import FavoritesCarousel from "@/app/cuenta/favorites-carousel"')).toBe(
      true
    );
    expect(profile.includes("Tus juegos favoritos")).toBe(true);

    const carousel = readSource("app/cuenta/favorites-carousel.tsx");
    expect(carousel.includes('className="favorites-carousel"')).toBe(true);
    expect(carousel.includes('aria-label="Tus juegos favoritos"')).toBe(true);
  });

  it("keeps the admin Top 5 favorites panel", () => {
    const content = readSource("admin/src/screens/Content.tsx");
    expect(content.includes("Top 5 juegos favoritos")).toBe(true);
  });
});
