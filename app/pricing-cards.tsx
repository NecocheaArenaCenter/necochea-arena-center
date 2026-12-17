"use client";

import type { PricingTier } from "@/lib/mock-db";
import {
  buildTeamSelectionUrl,
  getCalendarScrollBehavior,
  requestTeamSelection,
} from "@/app/booking-team-selection";

function formatPrice(amount: number) {
  return `$${new Intl.NumberFormat("es-AR", { maximumFractionDigits: 0 }).format(amount)}`;
}

function scrollToCalendar(attempts = 0) {
  const calendar = document.getElementById("calendario");
  if (calendar) {
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    calendar.scrollIntoView({
      behavior: getCalendarScrollBehavior(reduceMotion),
      block: "start",
    });
    return;
  }
  if (attempts >= 60) return;
  window.requestAnimationFrame(() => scrollToCalendar(attempts + 1));
}

export default function PricingCards({ prices }: { prices: readonly PricingTier[] }) {
  function selectTeam(next: number) {
    // Sync the team query and #calendario URL without reloading or adding history.
    // Passing null state lets Next keep its canonical URL and internal history state in sync.
    window.history.replaceState(
      null,
      "",
      buildTeamSelectionUrl(window.location.pathname, window.location.search, next)
    );
    scrollToCalendar();
  }

  return (
    <div className="price-grid">
      {prices.map((price) => (
        <button
          type="button"
          key={price.playerCount}
          className={`price-card ${price.isFeatured ? "price-card--featured" : ""}`}
          data-player-count={price.playerCount}
          aria-label={`${price.label}: ${formatPrice(price.hourlyPriceArs)} por hora. Ver disponibilidad y reservar`}
          onClick={() => selectTeam(requestTeamSelection(price.playerCount))}
        >
          <span className="price-card__players">{price.label}</span>
          <span className="price-card__amount">{formatPrice(price.hourlyPriceArs)}<span> / hora</span></span>
          {price.isFeatured && (
            <span className="price-card__note">EL FAVORITO DEL TEAM</span>
          )}
        </button>
      ))}
    </div>
  );
}
