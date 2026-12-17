import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { beforeEach, describe, expect, it } from "vitest";
import {
  buildTeamSelectionUrl,
  clearLatestTeamSelection,
  consumeLatestTeamSelection,
  getCalendarScrollBehavior,
  getLatestTeamSelection,
  requestTeamSelection,
  subscribeTeamSelection,
} from "../app/booking-team-selection";

function readSource(relative: string) {
  return readFileSync(fileURLToPath(new URL(`../${relative}`, import.meta.url)), "utf8");
}

describe("F37 pricing/team CTA no-reload UX", () => {
  const page = readSource("app/page.tsx");
  const pricingCards = readSource("app/pricing-cards.tsx");
  const calendar = readSource("app/booking-calendar.tsx");
  const globals = readSource("app/globals.css");

  beforeEach(() => {
    clearLatestTeamSelection();
  });

  it("removes the redundant Quiero reservar CTA", () => {
    expect(page).not.toContain("Quiero reservar");
    expect(pricingCards).not.toContain("Quiero reservar");
    expect(globals).not.toContain(".pricing-cta");
  });

  it("renders pricing cards as standalone buttons with no nested interactive elements", () => {
    expect(pricingCards).toContain("<button");
    expect(pricingCards).toContain('type="button"');
    expect(pricingCards).toContain("data-player-count={price.playerCount}");
    expect(pricingCards).toContain(
      'aria-label={`${price.label}: ${formatPrice(price.hourlyPriceArs)} por hora. Ver disponibilidad y reservar`}'
    );
    expect(pricingCards.match(/<button/g)).toHaveLength(1);

    const buttonStart = pricingCards.indexOf("<button");
    const buttonEnd = pricingCards.indexOf("</button>", buttonStart);
    expect(buttonStart).toBeGreaterThan(-1);
    expect(buttonEnd).toBeGreaterThan(buttonStart);
    const buttonBlock = pricingCards.slice(buttonStart, buttonEnd);
    expect(buttonBlock).not.toMatch(/<a[\s>]/);
    expect(pricingCards).toContain('<span className="price-card__amount">');
    expect(pricingCards).not.toContain('<p className="price-card__amount">');
  });

  it("clamps and broadcasts team selection requests, retaining the latest value", () => {
    expect(requestTeamSelection(0)).toBe(1);
    expect(requestTeamSelection(7)).toBe(6);
    expect(requestTeamSelection("3" as unknown as number)).toBe(3);
    expect(requestTeamSelection(4.6)).toBe(5);
    expect(getLatestTeamSelection()).toBe(5);

    const received: number[] = [];
    const unsubscribe = subscribeTeamSelection((count) => received.push(count));
    expect(getLatestTeamSelection()).toBe(5);
    expect(requestTeamSelection(2)).toBe(2);
    expect(received).toEqual([2]);
    unsubscribe();
    requestTeamSelection(6);
    expect(received).toEqual([2]);
    expect(getLatestTeamSelection()).toBe(6);
  });

  it("retains the latest request for a calendar mounted later", () => {
    requestTeamSelection(3);
    expect(getLatestTeamSelection()).toBe(3);
    const received: number[] = [];
    const unsubscribe = subscribeTeamSelection((count) => received.push(count));
    const latest = consumeLatestTeamSelection();
    if (latest !== null) {
      // Mirrors the BookingCalendar mount effect.
      received.push(latest);
    }
    unsubscribe();
    expect(received).toEqual([3]);
    expect(consumeLatestTeamSelection()).toBeNull();
    expect(getLatestTeamSelection()).toBeNull();
  });

  it("builds the calendar URL with existing params preserved and team clamped", () => {
    expect(buildTeamSelectionUrl("/", "?cuenta=reservas&reset=1", 4)).toBe(
      "/?cuenta=reservas&reset=1&team=4#calendario"
    );
    expect(buildTeamSelectionUrl("/", "", 9)).toBe("/?team=6#calendario");
    expect(buildTeamSelectionUrl("/", "?team=2&cuenta=reservas", 0)).toBe(
      "/?team=1&cuenta=reservas#calendario"
    );
    expect(buildTeamSelectionUrl("/", "?cuenta=reservas", 3)).not.toContain("??");
  });

  it("uses reduced-motion aware smooth scrolling with a bounded mount retry", () => {
    expect(getCalendarScrollBehavior(true)).toBe("auto");
    expect(getCalendarScrollBehavior(false)).toBe("smooth");
    expect(pricingCards).toContain('window.matchMedia("(prefers-reduced-motion: reduce)")');
    expect(pricingCards).toContain('document.getElementById("calendario")');
    expect(pricingCards).toContain("requestAnimationFrame");
    expect(pricingCards).toContain("scrollIntoView");
  });

  it("gives price cards button reset styling and keeps focus styles", () => {
    const start = globals.indexOf(".price-card {");
    expect(start).toBeGreaterThan(-1);
    const end = globals.indexOf("}", start);
    const block = globals.slice(start, end + 1);
    expect(block).toContain("width: 100%;");
    expect(block).toContain("font: inherit;");
    expect(block).toContain("color: inherit;");
    expect(block).toContain("text-align: left;");
    expect(block).toContain("cursor: pointer;");
    expect(block).toContain("appearance: none;");
    expect(globals).toContain(".price-card:focus-visible");
  });

  it("subscribes the calendar to live team selection and uses the current player count", () => {
    expect(calendar).toContain("subscribeTeamSelection");
    expect(calendar).toContain("consumeLatestTeamSelection");
    expect(calendar).toContain("clearLatestTeamSelection");
    expect(calendar).not.toContain("getLatestTeamSelection");

    const effectStart = calendar.indexOf("const applySelection");
    expect(effectStart).toBeGreaterThan(-1);
    const effectEnd = calendar.indexOf("}, []);", effectStart);
    const applyBlock = calendar.slice(
      effectStart,
      effectEnd === -1 ? calendar.length : effectEnd
    );
    expect(applyBlock).toContain("setInviteeUsernames");
    expect(applyBlock).toContain("setFormError(null)");
    expect(applyBlock).toContain("subscribeTeamSelection");

    const start = calendar.indexOf("function openReservation(");
    expect(start).toBeGreaterThan(-1);
    const nextFunction = calendar.indexOf("function ", start + 1);
    const openReservationBlock = calendar.slice(
      start,
      nextFunction === -1 ? calendar.length : nextFunction
    );
    expect(openReservationBlock).toContain("clampTeamSize(playerCount)");
    expect(openReservationBlock).not.toContain("initialTeamSize");

    expect(pricingCards).toContain("window.history.replaceState");
    expect(pricingCards).toMatch(/replaceState\(\s*null,/);
    expect(pricingCards).not.toContain("router.push");
  });

  it("keeps the server deep link wiring intact", () => {
    expect(page).toContain("await searchParams");
    expect(page).toContain("clampTeamSize(team)");
    expect(page).toContain("<BookingCalendarLoader initialTeamSize={initialTeamSize}");
    expect(page).toContain("<PricingCards prices={prices}");
  });

  it("has no query-string team anchor links left in the public page", () => {
    for (const source of [page, pricingCards]) {
      expect(source).not.toMatch(/href=\{\s*`\?team=/);
      expect(source).not.toMatch(/href=["']\?team=/);
    }
  });
});
