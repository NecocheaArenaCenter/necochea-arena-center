import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  SITE_TIME_ZONE,
  filterVisibleSlots,
  getSiteNowParts,
  getSlotEndMinutes,
  isSlotVisible,
  parseTimeToMinutes,
} from "../lib/booking/visible-slots";

function readSource(relative: string) {
  return readFileSync(fileURLToPath(new URL("../" + relative, import.meta.url)), "utf8");
}

function toMinutes(time: string) {
  const [h, m] = time.split(":").map(Number);
  return h * 60 + m;
}

function toTime(minutes: number) {
  const h = Math.floor(minutes / 60).toString().padStart(2, "0");
  const m = (minutes % 60).toString().padStart(2, "0");
  return `${h}:${m}`;
}

function makeSlots(opening: string, closing: string, duration: number) {
  return Array.from(
    { length: Math.floor((toMinutes(closing) - toMinutes(opening)) / duration) },
    (_, index) => {
      const start = toMinutes(opening) + index * duration;
      return { start: toTime(start), end: toTime(start + duration) };
    }
  );
}

// America/Argentina/Buenos_Aires is UTC-3 year-round (no DST).
const TODAY = "2026-12-28";
const at = (date: string, hours: number, minutes: number) =>
  new Date(
    `${date}T${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:00.000-03:00`
  );

const daySlots = makeSlots("09:00", "20:00", 60);

describe("F40 visible-slots helper", () => {
  it("computes Argentina date/time around UTC boundaries", () => {
    expect(SITE_TIME_ZONE).toBe("America/Argentina/Buenos_Aires");

    // 2026-12-29 02:30 UTC is still 2026-12-28 23:30 in Argentina.
    expect(getSiteNowParts(new Date("2026-12-29T02:30:00.000Z"))).toEqual({
      date: "2026-12-28",
      hours: 23,
      minute: 30,
      minutes: 23 * 60 + 30,
    });

    // 03:00 UTC is midnight in Argentina.
    const midnight = getSiteNowParts(new Date("2026-12-29T03:00:00.000Z"));
    expect(midnight.date).toBe("2026-12-29");
    expect(midnight.minutes).toBe(0);

    // 16:05 UTC is 13:05 in Argentina.
    const afternoon = getSiteNowParts(new Date("2026-12-28T16:05:00.000Z"));
    expect(afternoon.date).toBe(TODAY);
    expect(afternoon.hours).toBe(13);
    expect(afternoon.minute).toBe(5);
    expect(afternoon.minutes).toBe(13 * 60 + 5);
  });

  it("keeps the in-progress slot and hides ended slots at 13:05", () => {
    const visible = filterVisibleSlots(daySlots, TODAY, {
      now: new Date("2026-12-28T16:05:00.000Z"),
      slotDurationMinutes: 60,
    });
    const starts = visible.map((slot) => slot.start);
    expect(starts).toContain("13:00");
    expect(starts).not.toContain("12:00");
    expect(starts[0]).toBe("13:00");
    expect(starts[starts.length - 1]).toBe("19:00");
    expect(visible.find((slot) => slot.start === "13:00")?.end).toBe("14:00");
  });

  it("keeps the 13:00-14:00 slot at exactly 13:00 and hides it at exactly 14:00", () => {
    const at1300 = filterVisibleSlots(daySlots, TODAY, {
      now: at(TODAY, 13, 0),
      slotDurationMinutes: 60,
    }).map((slot) => slot.start);
    expect(at1300).toContain("13:00");
    expect(at1300).not.toContain("12:00");

    const at1400 = filterVisibleSlots(daySlots, TODAY, {
      now: at(TODAY, 14, 0),
      slotDurationMinutes: 60,
    }).map((slot) => slot.start);
    expect(at1400).not.toContain("13:00");
    expect(at1400).toContain("14:00");

    const at1359 = filterVisibleSlots(daySlots, TODAY, {
      now: at(TODAY, 13, 59),
      slotDurationMinutes: 60,
    }).map((slot) => slot.start);
    expect(at1359).toContain("13:00");
  });

  it("returns every slot for future and past dates (admin historical)", () => {
    const now = at(TODAY, 18, 0);
    const future = filterVisibleSlots(daySlots, "2026-12-29", {
      now,
      slotDurationMinutes: 60,
    });
    expect(future).toEqual(daySlots);
    expect(future).toHaveLength(daySlots.length);

    const past = filterVisibleSlots(daySlots, "2026-12-27", {
      now,
      slotDurationMinutes: 60,
    });
    expect(past).toEqual(daySlots);
    expect(past).toHaveLength(daySlots.length);

    // Input array is never mutated.
    expect(daySlots).toHaveLength(11);
  });

  it("supports non-60-minute slot durations (30 and 45 minutes)", () => {
    const slots30 = makeSlots("13:00", "15:00", 30);
    expect(
      filterVisibleSlots(slots30, TODAY, {
        now: at(TODAY, 13, 30),
        slotDurationMinutes: 30,
      }).map((slot) => slot.start)
    ).toEqual(["13:30", "14:00", "14:30"]);

    expect(
      filterVisibleSlots(slots30, TODAY, {
        now: at(TODAY, 13, 29),
        slotDurationMinutes: 30,
      }).map((slot) => slot.start)
    ).toEqual(["13:00", "13:30", "14:00", "14:30"]);

    const slots45 = makeSlots("13:00", "15:00", 45);
    expect(getSlotEndMinutes("13:00", 45)).toBe(13 * 60 + 45);
    expect(
      filterVisibleSlots(slots45, TODAY, {
        now: at(TODAY, 13, 44),
        slotDurationMinutes: 45,
      }).map((slot) => slot.start)
    ).toEqual(["13:00", "13:45"]);
    expect(
      filterVisibleSlots(slots45, TODAY, {
        now: at(TODAY, 13, 45),
        slotDurationMinutes: 45,
      }).map((slot) => slot.start)
    ).toEqual(["13:45"]);
  });

  it("handles end-of-day slots without overnight wrap-around", () => {
    expect(parseTimeToMinutes("23:30")).toBe(23 * 60 + 30);
    expect(getSlotEndMinutes("23:30", 60)).toBe(24 * 60 + 30);
    const lastSlot = [{ start: "23:30", end: "00:30" }];
    expect(
      filterVisibleSlots(lastSlot, TODAY, {
        now: at(TODAY, 23, 59),
        slotDurationMinutes: 60,
      })
    ).toEqual(lastSlot);
    expect(
      isSlotVisible("23:30", TODAY, {
        now: at(TODAY, 23, 59),
        slotDurationMinutes: 60,
      })
    ).toBe(true);
    expect(
      isSlotVisible("23:00", TODAY, {
        now: at(TODAY, 23, 59),
        slotDurationMinutes: 60,
      })
    ).toBe(true);
    expect(
      isSlotVisible("22:00", TODAY, {
        now: at(TODAY, 23, 59),
        slotDurationMinutes: 60,
      })
    ).toBe(false);
    expect(
      isSlotVisible("12:00", TODAY, {
        now: at(TODAY, 13, 0),
        slotDurationMinutes: 60,
      })
    ).toBe(false);
  });

  it("isSlotVisible agrees with filterVisibleSlots for today", () => {
    const now = at(TODAY, 13, 5);
    const visibleStarts = new Set(
      filterVisibleSlots(daySlots, TODAY, { now, slotDurationMinutes: 60 }).map(
        (slot) => slot.start
      )
    );
    for (const slot of daySlots) {
      expect(isSlotVisible(slot.start, TODAY, { now, slotDurationMinutes: 60 })).toBe(
        visibleStarts.has(slot.start)
      );
    }
    expect(isSlotVisible(daySlots[0].start, "2026-12-27", { now, slotDurationMinutes: 60 })).toBe(true);
    expect(isSlotVisible(daySlots[0].start, "2026-12-30", { now, slotDurationMinutes: 60 })).toBe(true);
  });
});

describe("F40 public calendar integration (static source checks)", () => {
  const calendar = readSource("app/booking-calendar.tsx");

  it("imports the helper and keeps the server-provided today as SSR fallback", () => {
    expect(calendar).toContain('from "@/lib/booking/visible-slots"');
    expect(calendar).toContain("filterVisibleSlots");
    expect(calendar).toContain("getSiteNowParts");
    expect(calendar).toContain("isSlotVisible");
    expect(calendar).toContain('useState<Date | null>(null)');
    expect(calendar).toContain("const siteNowParts = siteNow ? getSiteNowParts(siteNow) : null;");
    expect(calendar).toContain(
      "const effectiveToday = siteNowParts ? siteNowParts.date : today;"
    );
  });

  it("tracks client now with a timer, visibilitychange and focus listeners", () => {
    expect(calendar).toContain("window.setInterval(updateSiteNow, 30_000)");
    expect(calendar).toContain("window.clearInterval(intervalId)");
    expect(calendar).toContain('document.addEventListener("visibilitychange", handleVisibilityChange)');
    expect(calendar).toContain('document.removeEventListener("visibilitychange", handleVisibilityChange)');
    expect(calendar).toContain('document.visibilityState === "visible"');
    expect(calendar).toContain('window.addEventListener("focus", updateSiteNow)');
    expect(calendar).toContain('window.removeEventListener("focus", updateSiteNow)');
  });

  it("filters rendered slots and does not render before hydration", () => {
    expect(calendar).toContain("const visibleTimeSlots = useMemo(() => {");
    expect(calendar).toContain("if (!siteNow) return timeSlots;");
    expect(calendar).toContain("return filterVisibleSlots(timeSlots, selectedDate, {");
    expect(calendar).toContain("now: siteNow,");
    expect(calendar).toContain("slotDurationMinutes,");
    expect(calendar).toContain("{visibleTimeSlots.map(({ start, end }) => {");
    expect(calendar.includes("{timeSlots.map(({ start, end }) => {")).toBe(false);
  });

  it("clears a selected slot that becomes hidden and explains why", () => {
    const start = calendar.indexOf("const updateSiteNow = () => {");
    const end = calendar.indexOf("const intervalId = window.setInterval(updateSiteNow", start);
    const updateBody = calendar.slice(start, end);
    expect(updateBody).toContain("const stillVisible = filterVisibleSlots(timeSlots, date, {");
    expect(updateBody).toContain(".some((slot) => slot.start === box.startTime);");
    expect(updateBody).toContain("if (stillVisible) return;");
    expect(updateBody).toContain("setSelectedBox(null);");
    expect(updateBody).toContain("setFormError(null);");
    expect(updateBody).toContain("El turno seleccionado ya no está disponible. Elegí otro horario.");
    expect(updateBody).toContain("if (!canViewPastDays && date < nowParts.date) {");
    expect(calendar).toContain("selectedDateRef.current = selectedDate;");
    expect(calendar).toContain("selectedBoxRef.current = selectedBox;");
  });

  it("guards openReservation against hidden or past slots with a friendly notice", () => {
    const start = calendar.indexOf("function openReservation(");
    const end = calendar.indexOf("function updatePlayerCount(", start);
    const openReservation = calendar.slice(start, end);

    expect(openReservation).toContain("if (!selectedDate || selectedDate < effectiveToday) {");
    expect(openReservation).toContain("No se pueden reservar turnos de fechas pasadas.");
    expect(openReservation).toContain("isSlotVisible(startTime, selectedDate, {");
    expect(openReservation).toContain("visibleTimeSlots.some((slot) => slot.start === startTime)");
    expect(openReservation).toContain("Ese turno ya no está disponible. Elegí un horario vigente.");
    expect(openReservation).toContain("setSlotNotice(null);");
    expect(openReservation).toContain("setSelectedBox({ boxId, startTime });");
  });

  it("re-validates the slot when submitting the reservation form", () => {
    const start = calendar.indexOf("async function handleReservationSubmit(");
    const end = calendar.indexOf("const visibleLegendStates", start);
    const submit = calendar.slice(start, end);
    expect(submit).toContain("isSlotVisible(selectedBox.startTime, selectedDate, {");
    expect(submit).toContain("selectedDate < effectiveToday ||");
    expect(submit).toContain("Ese turno ya no está disponible. Elegí un horario vigente.");
    expect(submit).toContain("createPublicReservationAction");
  });

  it("renders an explicit empty state when today has no remaining slots", () => {
    expect(calendar).toContain("{visibleTimeSlots.length === 0 ? (");
    expect(calendar).toContain("No quedan turnos disponibles para hoy.");
    expect(calendar).toContain('className="booking-day__empty"');
    expect(calendar).toContain('role="status"');
    expect(calendar).toContain("{slotNotice}");
  });

  it("keeps past-day visibility admin-gated and adds the empty-state style", () => {
    expect(calendar).toContain("const isPast = date < effectiveToday;");
    expect(calendar).toContain("if (isPast && !canViewPastDays) {");
    expect(calendar).toContain("const isToday = date === effectiveToday;");
    expect(calendar).toContain("const isPastDate = selectedDate < effectiveToday;");
    const css = readSource("app/globals.css");
    expect(css).toContain(".booking-day__empty {");
    expect(css).toContain(".booking-day__notice {");
  });
});
