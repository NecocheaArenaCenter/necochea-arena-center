import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { clampTeamSize } from "../lib/booking/team-size";

function readSource(relative: string) {
  return readFileSync(fileURLToPath(new URL(`../${relative}`, import.meta.url)), "utf8");
}

function declarationBlock(source: string, startIndex: number) {
  const endIndex = source.indexOf("}", startIndex);
  return source.slice(startIndex, endIndex === -1 ? source.length : endIndex + 1);
}

describe("F16 clampTeamSize", () => {
  it("parses numeric strings and clamps to the supported team range", () => {
    expect(clampTeamSize("5")).toBe(5);
    expect(clampTeamSize(6)).toBe(6);
    expect(clampTeamSize(0)).toBe(1);
    expect(clampTeamSize("7")).toBe(6);
    expect(clampTeamSize(undefined)).toBe(1);
    expect(clampTeamSize("abc")).toBe(1);
    expect(clampTeamSize("3.6")).toBe(3);
  });
});

describe("F16 pricing card preselects team size", () => {
  const page = readSource("app/page.tsx");
  const pricingCards = readSource("app/pricing-cards.tsx");
  const loader = readSource("app/booking-calendar-loader.tsx");
  const calendar = readSource("app/booking-calendar.tsx");

  it("selects the team size from each pricing card button without reloading", () => {
    expect(pricingCards).toContain("<button");
    expect(pricingCards).toContain('type="button"');
    expect(pricingCards).toContain("data-player-count={price.playerCount}");
    expect(pricingCards).toContain("requestTeamSelection(price.playerCount)");
  });

  it("awaits searchParams and derives the initial team size", () => {
    expect(page).toContain("await searchParams");
    expect(page).toContain("clampTeamSize(team)");
    expect(page).toContain("<BookingCalendarLoader initialTeamSize={initialTeamSize}");
  });

  it("forwards the initial team size through the loader", () => {
    expect(loader).toContain("initialTeamSize={initialTeamSize}");
  });

  it("initializes the calendar from the preselected team size", () => {
    expect(calendar).toContain("clampTeamSize(initialTeamSize)");
    expect(calendar).not.toMatch(/setPlayerCount\(1\)/);
  });

  it("sizes the invitee list when opening a reservation", () => {
    expect(calendar).toContain("setInviteeUsernames(Array.from({ length: currentCount - 1 }");
    expect(calendar).not.toContain("setInviteeUsernames([])");
  });
});

describe("F16 price card label sizing", () => {
  it("uses 14px on desktop and 13px on mobile", () => {
    const globals = readSource("app/globals.css");
    const firstIndex = globals.indexOf(".price-card__players {");
    expect(firstIndex).toBeGreaterThan(-1);

    const firstBlock = declarationBlock(globals, firstIndex);
    expect(firstBlock).toContain("font-size: 14px;");

    const mobileIndex = globals.indexOf(".price-card__players {", firstIndex + 1);
    expect(mobileIndex).toBeGreaterThan(firstIndex);

    const mobileBlock = declarationBlock(globals, mobileIndex);
    expect(mobileBlock).toContain("font-size: 13px;");
  });
});
