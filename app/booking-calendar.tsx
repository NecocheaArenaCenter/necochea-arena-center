"use client";

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { createPortal } from "react-dom";
import {
  createPublicReservationAction,
  type PublicReservationDetails,
} from "@/app/reservations/actions";
import ReservationSuccessPanel from "@/app/reservation-success-panel";
import type {
  BoxMaintenance,
  PcBox,
  PricingTier,
  Reservation,
  UserRole,
} from "@/lib/mock-db";
import { allocateBoxes } from "@/lib/reservations/allocation.mjs";
import { clampTeamSize } from "@/lib/booking/team-size";
import { filterTeammateOptions } from "@/lib/booking/teammate-options";
import {
  filterVisibleSlots,
  getSiteNowParts,
  isSlotVisible,
} from "@/lib/booking/visible-slots";
import {
  clearLatestTeamSelection,
  consumeLatestTeamSelection,
  subscribeTeamSelection,
} from "@/app/booking-team-selection";

type Viewer = {
  id: string;
  username: string;
  role: UserRole;
} | null;

type PlayerOption = {
  id: string;
  username: string;
};

type BookingCalendarProps = {
  today: string;
  canViewPastDays: boolean;
  viewer: Viewer;
  playerOptions: readonly PlayerOption[];
  inviteOptions: readonly PlayerOption[];
  boxes: readonly PcBox[];
  maintenance: readonly BoxMaintenance[];
  reservations: readonly Reservation[];
  pricing: readonly PricingTier[];
  games: readonly { id: string; title: string }[];
  openingTime: string;
  closingTime: string;
  slotDurationMinutes: number;
  initialTeamSize?: number;
};

type SelectedBox = {
  boxId: string;
  startTime: string;
};

type BoxState =
  | "available"
  | "pending_payment"
  | "reserved"
  | "occupied"
  | "completed"
  | "maintenance";

const weekDays = ["Dom", "Lun", "Mar", "Mié", "Jue", "Vie", "Sáb"];

const boxStateLabels: Record<BoxState, string> = {
  available: "Disponible",
  pending_payment: "En proceso",
  reserved: "Reservada",
  occupied: "Ocupada",
  completed: "Completada",
  maintenance: "Mantenimiento",
};

function toMinutes(time: string) {
  const [hours, minutes] = time.split(":").map(Number);
  return hours * 60 + minutes;
}

function toTime(minutes: number) {
  const hours = Math.floor(minutes / 60).toString().padStart(2, "0");
  const remainder = (minutes % 60).toString().padStart(2, "0");
  return `${hours}:${remainder}`;
}

function formatPrice(amount: number) {
  return `$${new Intl.NumberFormat("es-AR", { maximumFractionDigits: 0 }).format(amount)}`;
}

function formatCalendarDate(date: string) {
  const [year, month, day] = date.split("-").map(Number);
  return new Intl.DateTimeFormat("es-AR", {
    weekday: "long",
    day: "numeric",
    month: "long",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(year, month - 1, day, 12)));
}

function isOverlapping(start: string, end: string, slotStart: string, slotEnd: string) {
  return toMinutes(start) < toMinutes(slotEnd) && toMinutes(end) > toMinutes(slotStart);
}

function getBoxReservation(
  date: string,
  boxId: string,
  startTime: string,
  endTime: string,
  reservations: readonly Reservation[]
) {
  return reservations.find(
    (item) =>
      item.date === date &&
      item.boxIds.includes(boxId) &&
      item.status !== "cancelled" &&
      isOverlapping(item.startTime, item.endTime, startTime, endTime)
  );
}

function getBoxState(
  date: string,
  boxId: string,
  startTime: string,
  endTime: string,
  maintenance: readonly BoxMaintenance[],
  reservations: readonly Reservation[]
): BoxState {
  const maintenanceBlock = maintenance.find(
    (block) =>
      block.date === date &&
      block.boxIds.includes(boxId) &&
      isOverlapping(block.startTime, block.endTime, startTime, endTime)
  );
  if (maintenanceBlock) return "maintenance";

  const reservation = getBoxReservation(date, boxId, startTime, endTime, reservations);

  if (!reservation) return "available";
  if (reservation.status === "completed") return "completed";
  if (
    reservation.status === "pending_payment" ||
    reservation.status === "reserved" ||
    reservation.status === "occupied"
  ) {
    return reservation.status;
  }
  return "available";
}

function getBoxPlayerUsername(
  date: string,
  boxId: string,
  startTime: string,
  endTime: string,
  reservations: readonly Reservation[],
  playerOptions: readonly PlayerOption[]
) {
  const reservation = getBoxReservation(date, boxId, startTime, endTime, reservations);
  if (!reservation) return null;

  const playerIndex = reservation.boxIds.indexOf(boxId);
  const playerId = reservation.playerProfileIds[playerIndex];
  // A null slot is a guest (created by the admin, no account): never expose PII.
  if (playerId === null) return "Invitado";
  const effectiveId = playerId ?? reservation.organizerProfileId;
  return playerOptions.find((player) => player.id === effectiveId)?.username ?? null;
}

type TeammateAutocompleteProps = {
  id: string;
  label: string;
  value: string;
  options: readonly PlayerOption[];
  exclude: readonly string[];
  placeholder?: string;
  required?: boolean;
  onChange: (username: string) => void;
};

function TeammateAutocomplete({
  id,
  label,
  value,
  options,
  exclude,
  placeholder,
  required,
  onChange,
}: TeammateAutocompleteProps) {
  // `query` holds the text the user is actively typing. It stays empty after a
  // selection so refocusing a field with a chosen username never opens the list.
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [highlighted, setHighlighted] = useState(0);
  const containerRef = useRef<HTMLDivElement>(null);
  const composingRef = useRef(false);
  const listId = `${id}-listbox`;

  useEffect(() => {
    if (!open) return;
    function handlePointerDown(event: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    }
    document.addEventListener("mousedown", handlePointerDown);
    return () => document.removeEventListener("mousedown", handlePointerDown);
  }, [open]);

  const matches = useMemo(
    () => filterTeammateOptions(options, query, exclude),
    [options, query, exclude]
  );

  const showList = open && query.trim().length > 0 && value.trim().length > 0;
  const activeIndex = matches.length === 0 ? -1 : Math.min(highlighted, matches.length - 1);

  function applyTypedText(nextValue: string) {
    setQuery(nextValue);
    setOpen(nextValue.trim().length > 0);
    setHighlighted(0);
  }

  function commit(option: PlayerOption) {
    onChange(option.username);
    setQuery("");
    setOpen(false);
    setHighlighted(0);
  }

  function clear() {
    onChange("");
    setQuery("");
    setOpen(false);
    setHighlighted(0);
  }

  function handleKeyDown(event: ReactKeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing || composingRef.current) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (query.trim().length === 0) return;
      if (!open) {
        setOpen(true);
        setHighlighted(0);
        return;
      }
      setHighlighted((index) => Math.min(index + 1, Math.max(matches.length - 1, 0)));
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      setHighlighted((index) => Math.max(index - 1, 0));
      return;
    }
    if (event.key === "Enter" && showList && activeIndex >= 0 && matches[activeIndex]) {
      event.preventDefault();
      commit(matches[activeIndex]);
      return;
    }
    if (event.key === "Escape") {
      setOpen(false);
    }
  }

  return (
    <div className="booking-form__teammate">
      <label htmlFor={id}>{label}</label>
      <div className="booking-autocomplete" ref={containerRef}>
        <input
          id={id}
          type="text"
          role="combobox"
          aria-expanded={showList}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={
            showList && activeIndex >= 0 ? `${id}-option-${activeIndex}` : undefined
          }
          autoComplete="off"
          value={value}
          required={required}
          placeholder={placeholder ?? "Escribí el nick registrado"}
          onCompositionStart={() => {
            composingRef.current = true;
            setOpen(false);
          }}
          onCompositionEnd={(event) => {
            composingRef.current = false;
            applyTypedText(event.currentTarget.value);
          }}
          onChange={(event) => {
            const nextValue = event.target.value;
            onChange(nextValue);
            if (composingRef.current) {
              setQuery(nextValue);
              setOpen(false);
              return;
            }
            applyTypedText(nextValue);
          }}
          onKeyDown={handleKeyDown}
        />
        {value ? (
          <button
            type="button"
            className="booking-autocomplete__clear"
            aria-label={`Limpiar ${label}`}
            onClick={clear}
          >
            ×
          </button>
        ) : null}
        {showList ? (
          <ul className="booking-autocomplete__list" role="listbox" id={listId}>
            {matches.length === 0 ? (
              <li className="booking-autocomplete__empty" role="presentation">
                Sin coincidencias.
              </li>
            ) : (
              matches.map((option, index) => (
                <li
                  key={option.id}
                  id={`${id}-option-${index}`}
                  role="option"
                  aria-selected={index === activeIndex}
                >
                  <button
                    type="button"
                    className={
                      "booking-autocomplete__option" +
                      (index === activeIndex ? " booking-autocomplete__option--active" : "")
                    }
                    tabIndex={-1}
                    onMouseDown={(event) => event.preventDefault()}
                    onMouseEnter={() => setHighlighted(index)}
                    onClick={() => commit(option)}
                  >
                    <span className="booking-autocomplete__username">@{option.username}</span>
                  </button>
                </li>
              ))
            )}
          </ul>
        ) : null}
      </div>
    </div>
  );
}

export default function BookingCalendar({
  today,
  canViewPastDays,
  viewer,
  playerOptions,
  inviteOptions,
  boxes,
  maintenance,
  reservations,
  pricing,
  games,
  openingTime,
  closingTime,
  slotDurationMinutes,
  initialTeamSize,
}: BookingCalendarProps) {
  const router = useRouter();
  const todayDate = new Date(`${today}T12:00:00`);
  const [visibleMonth, setVisibleMonth] = useState(
    () => new Date(todayDate.getFullYear(), todayDate.getMonth(), 1)
  );
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const [selectedBox, setSelectedBox] = useState<SelectedBox | null>(null);
  const [playerCount, setPlayerCount] = useState(() => clampTeamSize(initialTeamSize));
  const [durationHours, setDurationHours] = useState(1);
  const [selectedGameIds, setSelectedGameIds] = useState<string[]>([]);
  const [inviteeUsernames, setInviteeUsernames] = useState<string[]>([]);
  const [formError, setFormError] = useState<string | null>(null);
  const [confirmedReservation, setConfirmedReservation] =
    useState<PublicReservationDetails | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [siteNow, setSiteNow] = useState<Date | null>(null);
  const [slotNotice, setSlotNotice] = useState<string | null>(null);

  const dialogRef = useRef<HTMLElement>(null);
  const triggerRef = useRef<HTMLElement | null>(null);
  const formRef = useRef<HTMLElement>(null);
  const selectedDateRef = useRef<string | null>(null);
  const selectedBoxRef = useRef<SelectedBox | null>(null);
  const isDayOpen = Boolean(selectedDate);
  const siteNowParts = siteNow ? getSiteNowParts(siteNow) : null;
  const effectiveToday = siteNowParts ? siteNowParts.date : today;

  const timeSlots = useMemo(
    () =>
      Array.from(
        {
          length: Math.floor(
            (toMinutes(closingTime) - toMinutes(openingTime)) / slotDurationMinutes
          ),
        },
        (_, index) => {
          const start = toMinutes(openingTime) + index * slotDurationMinutes;
          return { start: toTime(start), end: toTime(start + slotDurationMinutes) };
        }
      ),
    [closingTime, openingTime, slotDurationMinutes]
  );

  // Keep the latest selection reachable from the clock callback without
  // re-arming the interval on every selection change.
  useEffect(() => {
    selectedDateRef.current = selectedDate;
    selectedBoxRef.current = selectedBox;
  }, [selectedDate, selectedBox]);

  // Keep Argentina "now" client-side only: null until mounted so SSR markup
  // and hydration match. Refresh on a short interval and when the tab returns.
  // If the clock advances (or the day changes) and the selected slot is no
  // longer visible, clear the selection and form error so nothing stale submits.
  useEffect(() => {
    const updateSiteNow = () => {
      const nextNow = new Date();
      const nowParts = getSiteNowParts(nextNow);
      setSiteNow(nextNow);

      const date = selectedDateRef.current;
      if (!date) return;
      if (!canViewPastDays && date < nowParts.date) {
        setSelectedDate(null);
        setSelectedBox(null);
        setSelectedGameIds([]);
        setConfirmedReservation(null);
        setFormError(null);
        setSlotNotice(null);
        return;
      }
      const box = selectedBoxRef.current;
      if (!box) return;
      const stillVisible = filterVisibleSlots(timeSlots, date, {
        now: nextNow,
        slotDurationMinutes,
      }).some((slot) => slot.start === box.startTime);
      if (stillVisible) return;
      setSelectedBox(null);
      setFormError(null);
      setSlotNotice("El turno seleccionado ya no está disponible. Elegí otro horario.");
    };
    updateSiteNow();
    const intervalId = window.setInterval(updateSiteNow, 30_000);
    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") updateSiteNow();
    };
    document.addEventListener("visibilitychange", handleVisibilityChange);
    window.addEventListener("focus", updateSiteNow);
    return () => {
      window.clearInterval(intervalId);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      window.removeEventListener("focus", updateSiteNow);
    };
  }, [canViewPastDays, slotDurationMinutes, timeSlots]);

  useEffect(() => {
    const applySelection = (count: number) => {
      const next = clampTeamSize(count);
      setPlayerCount(next);
      setInviteeUsernames((current) =>
        Array.from({ length: next - 1 }, (_, index) => current[index] ?? "")
      );
      setFormError(null);
    };
    const unsubscribe = subscribeTeamSelection(applySelection);
    const latest = consumeLatestTeamSelection();
    if (latest !== null) applySelection(latest);
    return () => {
      unsubscribe();
      clearLatestTeamSelection();
    };
  }, []);

  useEffect(() => {
    if (!isDayOpen) return;

    const previousOverflow = document.body.style.overflow;
    const previousPaddingRight = document.body.style.paddingRight;
    const scrollbarWidth = window.innerWidth - document.documentElement.clientWidth;
    if (scrollbarWidth > 0) {
      document.body.style.paddingRight = `${scrollbarWidth}px`;
    }
    document.body.style.overflow = "hidden";
    const trigger = triggerRef.current;

    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setSelectedDate(null);
        setSelectedBox(null);
        return;
      }

      if (event.key !== "Tab" || !dialogRef.current) return;

      const focusable = dialogRef.current.querySelectorAll<HTMLElement>(
        'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href]'
      );
      if (focusable.length === 0) return;

      const first = focusable[0];
      const last = focusable[focusable.length - 1];

      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }

    window.addEventListener("keydown", onKeyDown);

    return () => {
      document.body.style.overflow = previousOverflow;
      document.body.style.paddingRight = previousPaddingRight;
      window.removeEventListener("keydown", onKeyDown);
      trigger?.focus();
    };
  }, [isDayOpen]);

  useEffect(() => {
    if (!isDayOpen) return;
    dialogRef.current?.querySelector<HTMLButtonElement>(".booking-day-dialog__close")?.focus();
  }, [isDayOpen]);

  useEffect(() => {
    if (!selectedBox || !formRef.current) return;
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    formRef.current.scrollIntoView({
      block: "nearest",
      behavior: reduceMotion ? "auto" : "smooth",
    });
  }, [selectedBox]);

  const monthYear = visibleMonth.getFullYear();
  const monthIndex = visibleMonth.getMonth();
  const monthStart = new Date(monthYear, monthIndex, 1);
  const [effectiveTodayYear, effectiveTodayMonth] = effectiveToday.split("-").map(Number);
  const currentMonthStart = new Date(effectiveTodayYear, effectiveTodayMonth - 1, 1);
  const canGoToPreviousMonth = canViewPastDays || monthStart > currentMonthStart;
  const monthLabel = new Intl.DateTimeFormat("es-AR", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(monthYear, monthIndex, 1, 12)));

  const daysInMonth = new Date(monthYear, monthIndex + 1, 0).getDate();
  const calendarCells: (number | null)[] = [
    ...Array.from({ length: monthStart.getDay() }, () => null),
    ...Array.from({ length: daysInMonth }, (_, index) => index + 1),
  ];
  while (calendarCells.length % 7 !== 0) calendarCells.push(null);

  const slotStartMinutes = selectedBox ? toMinutes(selectedBox.startTime) : 0;
  const maxDuration = selectedBox
    ? Math.floor((toMinutes(closingTime) - slotStartMinutes) / slotDurationMinutes)
    : 1;
  const selectedTier = pricing.find((tier) => tier.playerCount === playerCount);

  const freeBoxes = useMemo(() => {
    if (!selectedDate || !selectedBox) return [];
    const startMinutes = toMinutes(selectedBox.startTime);
    return boxes
      .filter((box) =>
        Array.from({ length: durationHours }, (_, index) => {
          const slotStart = toTime(startMinutes + index * slotDurationMinutes);
          const slotEnd = toTime(startMinutes + (index + 1) * slotDurationMinutes);
          return (
            getBoxState(
              selectedDate,
              box.id,
              slotStart,
              slotEnd,
              maintenance,
              reservations
            ) === "available"
          );
        }).every(Boolean)
      )
      .map((box) => ({ id: box.id, side: box.side, number: box.number }));
  }, [
    reservations,
    boxes,
    durationHours,
    maintenance,
    selectedDate,
    selectedBox,
    slotDurationMinutes,
  ]);

  // Prefer contiguous same-side PCs; fall back to a best-effort allocation and
  // a warning when the free set is fragmented (F10).
  const allocationResult = useMemo(() => {
    if (!selectedDate || !selectedBox) return null;
    return allocateBoxes({
      freeBoxes,
      teamSize: playerCount,
      preferredBoxId: selectedBox.boxId,
    });
  }, [freeBoxes, playerCount, selectedBox, selectedDate]);

  const allocation = allocationResult ? allocationResult.boxes : [];
  const allocationWarning =
    allocationResult && allocation.length === playerCount ? allocationResult.warning : null;

  // Keep the team size within the PCs free for the whole interval.
  useEffect(() => {
    if (!allocationResult) return;
    const next = allocationResult.maxTeamSize >= 1 ? allocationResult.maxTeamSize : 1;
    if (next < playerCount) updatePlayerCount(next);
  }, [allocationResult, playerCount]);

  // Today's already-ended slots are hidden in Argentina time; past and future
  // dates keep all slots (admin can review historical days).
  const visibleTimeSlots = useMemo(() => {
    if (!selectedDate) return [];
    if (!siteNow) return timeSlots;
    return filterVisibleSlots(timeSlots, selectedDate, {
      now: siteNow,
      slotDurationMinutes,
    });
  }, [selectedDate, siteNow, slotDurationMinutes, timeSlots]);

  function getDaySummary(date: string) {
    const dayReservations = reservations.filter(
      (reservation) =>
        reservation.date === date && reservation.status !== "cancelled"
    );
    const dayMaintenance = maintenance.filter((block) => block.date === date);

    return (
      dayReservations.reduce((count, reservation) => count + reservation.boxIds.length, 0) +
      dayMaintenance.reduce((count, block) => count + block.boxIds.length, 0)
    );
  }

  function changeMonth(offset: number) {
    setVisibleMonth((month) => new Date(month.getFullYear(), month.getMonth() + offset, 1));
  }

  function openDay(day: number) {
    const date = `${monthYear}-${String(monthIndex + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    triggerRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setSelectedDate(date);
    setSelectedBox(null);
    setConfirmedReservation(null);
    setFormError(null);
    setSlotNotice(null);
  }

  function closeDay() {
    setSelectedDate(null);
    setSelectedBox(null);
    setSelectedGameIds([]);
    setConfirmedReservation(null);
    setFormError(null);
    setSlotNotice(null);
  }

  function openReservation(boxId: string, startTime: string) {
    if (!selectedDate || selectedDate < effectiveToday) {
      setSlotNotice("No se pueden reservar turnos de fechas pasadas.");
      return;
    }
    const currentNow = new Date();
    const slotStillVisible =
      isSlotVisible(startTime, selectedDate, {
        now: currentNow,
        slotDurationMinutes,
      }) &&
      visibleTimeSlots.some((slot) => slot.start === startTime);
    if (!slotStillVisible) {
      setSiteNow(currentNow);
      setSelectedBox(null);
      setFormError(null);
      setSlotNotice("Ese turno ya no está disponible. Elegí un horario vigente.");
      return;
    }
    setSlotNotice(null);
    setSelectedBox({ boxId, startTime });
    const currentCount = clampTeamSize(playerCount);
    setPlayerCount(currentCount);
    setDurationHours(1);
    setSelectedGameIds([]);
    setInviteeUsernames(Array.from({ length: currentCount - 1 }, () => ""));
    setFormError(null);
    setConfirmedReservation(null);
  }

  function updatePlayerCount(count: number) {
    setPlayerCount(count);
    setInviteeUsernames((current) =>
      Array.from({ length: count - 1 }, (_, index) => current[index] ?? "")
    );
    setFormError(null);
  }

  function setPrimaryGame(id: string | null) {
    setSelectedGameIds((current) => {
      if (!id) return current.slice(1);
      if (current[0] === id) return current;
      return [id, ...current.filter((value) => value !== id)];
    });
  }

  function addGame(id: string) {
    if (!id) return;
    setSelectedGameIds((current) =>
      current.includes(id) ? current : [...current, id]
    );
  }

  function removeGame(id: string) {
    setSelectedGameIds((current) => current.filter((value) => value !== id));
  }

  async function handleReservationSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isSubmitting) return;
    if (!selectedDate || !selectedBox || !selectedTier) return;

    const submitNow = new Date();
    if (
      selectedDate < effectiveToday ||
      !isSlotVisible(selectedBox.startTime, selectedDate, {
        now: submitNow,
        slotDurationMinutes,
      })
    ) {
      setSiteNow(submitNow);
      setSelectedBox(null);
      setFormError(null);
      setSlotNotice("Ese turno ya no está disponible. Elegí un horario vigente.");
      return;
    }

    if (!viewer) {
      setFormError("Iniciá sesión para confirmar tu reserva.");
      return;
    }

    const normalizedInvitees = inviteeUsernames.map((username) =>
      username.trim().toLowerCase()
    );
    if (normalizedInvitees.some((username) => !username)) {
      setFormError("Completá el nick de cada integrante del equipo.");
      return;
    }

    if (new Set(normalizedInvitees).size !== normalizedInvitees.length) {
      setFormError("No se puede repetir el nick de otro integrante.");
      return;
    }
    if (normalizedInvitees.includes(viewer.username.toLowerCase())) {
      setFormError("No podés invitarte a vos mismo: el organizador ya ocupa tu lugar.");
      return;
    }

    const invitedProfiles = normalizedInvitees.map((username) =>
      inviteOptions.find((profile) => profile.username.toLowerCase() === username)
    );
    if (invitedProfiles.some((profile) => !profile)) {
      setFormError("Cada integrante debe tener una cuenta NAC registrada.");
      return;
    }

    if (allocation.length !== playerCount) {
      setFormError("No hay suficientes PCs libres para todo el turno.");
      return;
    }

    setIsSubmitting(true);
    setFormError(null);
    try {
      const result = await createPublicReservationAction({
        date: selectedDate,
        startTime: selectedBox.startTime,
        durationHours,
        teamSize: playerCount,
        inviteeUsernames: normalizedInvitees,
        preferredBoxId: selectedBox.boxId,
        gameIds: [...selectedGameIds],
      });

      if (result.ok) {
        setConfirmedReservation(result.reservation);
        setSelectedBox(null);
        setSelectedGameIds([]);
        setFormError(null);
        router.refresh();
        return;
      }

      setFormError(result.message);
      if (
        result.status === 409 ||
        result.status === 422 ||
        result.code === "unauthenticated"
      ) {
        router.refresh();
      }
    } catch (error) {
      console.error("Could not create the public NAC reservation.", error);
      setFormError("No se pudo crear la reserva. Volvé a intentarlo.");
      router.refresh();
    } finally {
      setIsSubmitting(false);
    }
  }

  const visibleLegendStates: BoxState[] = canViewPastDays
    ? ["available", "reserved", "pending_payment", "occupied", "completed", "maintenance"]
    : ["available", "reserved", "pending_payment", "occupied", "maintenance"];

  return (
    <div className="booking-calendar" id="calendario">
      <p className="booking-transfer-notice" role="note">
        <strong>Reservas online con transferencia.</strong> La reserva queda pendiente hasta que confirmemos la transferencia.
        Elegí día, horario y PCs; al confirmar te mostramos el alias y las instrucciones para
        enviar el comprobante por WhatsApp.
      </p>

      <div className="booking-calendar__header">
        <div className="booking-calendar__heading">
          <span className="booking-calendar__eyebrow">
            {canViewPastDays ? "CALENDARIO ADMINISTRATIVO" : "ELEGÍ UNA FECHA"}
          </span>
          <h3>{monthLabel}</h3>
        </div>
        <div className="booking-calendar__navigation">
          <button
            type="button"
            aria-label="Mes anterior"
            disabled={!canGoToPreviousMonth}
            onClick={() => changeMonth(-1)}
          >
            ‹
          </button>
          <button
            type="button"
            aria-label="Mes siguiente"
            onClick={() => changeMonth(1)}
          >
            ›
          </button>
        </div>
      </div>

      <div className="booking-month__weekdays">
            {weekDays.map((day) => <span key={day}>{day}</span>)}
          </div>
          <div className="booking-month__grid">
            {calendarCells.map((day, index) => {
              if (!day) {
                return <span className="booking-month__empty" key={`empty-${index}`} aria-hidden="true" />;
              }

              const date = `${monthYear}-${String(monthIndex + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
              const isPast = date < effectiveToday;
              if (isPast && !canViewPastDays) {
                return <span className="booking-month__empty" key={date} aria-hidden="true" />;
              }

              const occupiedBoxes = getDaySummary(date);
              const isToday = date === effectiveToday;

              return (
                <button
                  className={`booking-day-button${isToday ? " is-today" : ""}${isPast ? " is-past" : ""}`}
                  type="button"
                  key={date}
                  aria-label={`${formatCalendarDate(date)}${occupiedBoxes ? `, ${occupiedBoxes} ${occupiedBoxes === 1 ? "PC" : "PCs"} con actividad` : ""}`}
                  aria-haspopup="dialog"
                  onClick={() => openDay(day)}
                >
                  <span>{day}</span>
                  {occupiedBoxes > 0 && (
                    <small>{occupiedBoxes} {occupiedBoxes === 1 ? "PC" : "PCs"}</small>
                  )}
                  {isToday && <i aria-hidden="true" />}
                </button>
              );
            })}
          </div>
          <div className="booking-month__footer">
            <span><i className="booking-state-dot booking-state-dot--available" /> Día disponible</span>
            {canViewPastDays && <span>Vista de administrador · incluye días pasados</span>}
          </div>

      {isDayOpen && selectedDate && createPortal(
        <div
          className="booking-day-dialog-backdrop"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) closeDay();
          }}
        >
          <section
            ref={dialogRef}
            className="booking-day-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="booking-day-title"
          >
            <div className="booking-day-dialog__header">
              <div className="booking-calendar__heading">
                <span className="booking-calendar__eyebrow">DISPONIBILIDAD DEL DÍA</span>
                <h3 id="booking-day-title">{formatCalendarDate(selectedDate)}</h3>
              </div>
              <button
                type="button"
                className="booking-day-dialog__close"
                aria-label="Cerrar calendario del día"
                onClick={closeDay}
              >
                ×
              </button>
            </div>

            <div className="booking-day-dialog__body">
              {confirmedReservation && (
                <ReservationSuccessPanel reservation={confirmedReservation} />
              )}

              {selectedBox && (
            <section ref={formRef} className="booking-form-panel" aria-labelledby="booking-form-title">
              <div className="booking-form-panel__header">
                <div>
                  <span className="booking-calendar__eyebrow">NUEVA RESERVA</span>
                  <h4 id="booking-form-title">
                    PC {selectedBox.boxId} · {selectedBox.startTime}
                  </h4>
                </div>
                <button
                  type="button"
                  className="booking-form-panel__close"
                  aria-label="Volver a los horarios"
                  onClick={() => setSelectedBox(null)}
                >
                  ×
                </button>
              </div>

                <form className="booking-form" onSubmit={handleReservationSubmit}>
                  <p className="booking-form__organizer">
                    Organiza: <strong>{viewer ? viewer.username : "Iniciá sesión para reservar"}</strong>
                  </p>

                  {!viewer && (
                    <div className="booking-login-required" role="status">
                      <p>Para reservar necesitás iniciar sesión con una cuenta verificada.</p>
                      <Link className="button button--primary" href="/login">
                        Iniciar sesión
                      </Link>
                      <Link className="booking-login-required__register" href="/registro">
                        ¿No tenés cuenta? Registrate
                      </Link>
                    </div>
                  )}

                  <label>
                    Cantidad de jugadores
                    <select
                      value={playerCount}
                      onChange={(event) => updatePlayerCount(Number(event.target.value))}
                    >
                      {pricing.map((tier) => {
                        const unavailable =
                          allocationResult !== null &&
                          tier.playerCount > allocationResult.maxTeamSize;
                        return (
                          <option
                            key={tier.playerCount}
                            value={tier.playerCount}
                            disabled={unavailable}
                          >
                            {tier.label}
                            {unavailable ? " · sin PCs libres" : ""}
                          </option>
                        );
                      })}
                    </select>
                  </label>

                  {playerCount > 1 && (
                    <div className="booking-form__teammates">
                      <span className="booking-form__section-label">Invitá a tu equipo</span>
                      {viewer === null ? (
                        <p className="booking-form__login-hint">
                          Iniciá sesión para buscar e invitar jugadores registrados a tu equipo.
                        </p>
                      ) : (
                        inviteeUsernames.map((username, index) => (
                          <TeammateAutocomplete
                            key={index}
                            id={`nac-player-${selectedBox.boxId}-${index}`}
                            label={`Jugador ${index + 2} · nick`}
                            value={username}
                            options={inviteOptions}
                            exclude={[
                              viewer.username,
                              ...inviteeUsernames.filter((_, itemIndex) => itemIndex !== index),
                            ].filter(Boolean)}
                            required
                            placeholder="Escribí j, juan, jose…"
                            onChange={(nextUsername) =>
                              setInviteeUsernames((current) =>
                                current.map((value, itemIndex) =>
                                  itemIndex === index ? nextUsername : value
                                )
                              )
                            }
                          />
                        ))
                      )}
                    </div>
                  )}

                  <label>
                    Duración
                    <select
                      value={durationHours}
                      onChange={(event) => setDurationHours(Number(event.target.value))}
                    >
                      {Array.from({ length: Math.max(1, maxDuration) }, (_, index) => (
                        <option key={index + 1} value={index + 1}>
                          {index + 1} {index === 0 ? "hora" : "horas"}
                        </option>
                      ))}
                    </select>
                  </label>

                  <fieldset className="booking-form__games">
                    <legend>Juegos (opcional)</legend>
                    <label>
                      ¿A qué van a jugar?
                      <select
                        value={selectedGameIds.length > 0 ? selectedGameIds[0] : ""}
                        onChange={(event) => setPrimaryGame(event.target.value || null)}
                      >
                        <option value="">- Sin juego -</option>
                        {games.map((game) => (
                          <option key={game.id} value={game.id}>
                            {game.title}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      ¿Van a jugar otro juego? (opcional)
                      <select
                        value=""
                        onChange={(event) => addGame(event.target.value)}
                        disabled={games.every((game) => selectedGameIds.includes(game.id))}
                      >
                        <option value="">- Agregar otro juego -</option>
                        {games
                          .filter((game) => !selectedGameIds.includes(game.id))
                          .map((game) => (
                            <option key={game.id} value={game.id}>
                              {game.title}
                            </option>
                          ))}
                      </select>
                    </label>
                    {selectedGameIds.length > 0 ? (
                      <div className="booking-form__game-chips">
                        {selectedGameIds.map((id, index) => {
                          const title = games.find((game) => game.id === id)?.title ?? id;
                          return (
                            <span
                              key={id}
                              className={
                                "booking-form__game-chip" +
                                (index === 0 ? " booking-form__game-chip--primary" : "")
                              }
                            >
                              <span>{title}</span>
                              {index === 0 ? <em>Primario</em> : null}
                              <button
                                type="button"
                                aria-label={"Quitar " + title}
                                onClick={() => removeGame(id)}
                              >
                                ×
                              </button>
                            </span>
                          );
                        })}
                      </div>
                    ) : null}
                    <p className="booking-form__note">
                      El primer juego es el primario y se guarda con la reserva.
                    </p>
                  </fieldset>

                  <div className="booking-form__allocation">
                    <span>
                      PCs libres para {durationHours} {durationHours === 1 ? "hora" : "horas"}:{" "}
                      {freeBoxes.length}
                      {allocationResult && allocationResult.maxTeamSize < 6
                        ? ` · máximo ${allocationResult.maxTeamSize} jugadores`
                        : ""}
                    </span>
                    <strong>
                      {allocation.length > 0
                        ? allocation.join(", ")
                        : "No hay PCs suficientes para esta duración"}
                    </strong>
                  </div>
                  {allocationWarning ? (
                    <p className="booking-feedback booking-feedback--warning" role="status">
                      {allocationWarning}
                    </p>
                  ) : null}

                  {selectedTier && (
                    <p className="booking-form__total">
                      Total estimado <strong>{formatPrice(selectedTier.hourlyPriceArs * durationHours)}</strong>
                    </p>
                  )}

                  {formError && (
                    <p className="booking-feedback booking-feedback--error" role="alert">
                      {formError}
                    </p>
                  )}

                  <button
                    className="button button--primary booking-form__submit"
                    type="submit"
                    disabled={isSubmitting || allocation.length !== playerCount}
                  >
                    {isSubmitting ? "Creando reserva..." : "Confirmar reserva"}
                  </button>
                  <p className="booking-form__note">
                    Al confirmar, la reserva queda pendiente hasta que confirmemos la transferencia.
                    Te mostramos el alias y las instrucciones para enviar el comprobante por
                    WhatsApp.
                  </p>
                </form>
            </section>
          )}

              <div className="booking-day__legend" aria-label="Estados de las PCs">
            {visibleLegendStates.map((state) => (
                <span key={state}>
                  <i className={`booking-state-dot booking-state-dot--${state}`} />
                  {boxStateLabels[state]}
                </span>
            ))}
          </div>

          <p className="booking-day__hint">
            Cada turno dura una hora. Los equipos ocupan una PC por integrante.
          </p>

          {slotNotice ? (
            <p className="booking-feedback booking-feedback--error booking-day__notice" role="alert">
              {slotNotice}
            </p>
          ) : null}

          {visibleTimeSlots.length === 0 ? (
            <p className="booking-day__empty" role="status">
              {selectedDate === effectiveToday
                ? "No quedan turnos disponibles para hoy."
                : "No hay turnos disponibles para esta fecha."}
            </p>
          ) : (
          <div className="booking-day__slots">
            {visibleTimeSlots.map(({ start, end }) => {
              const slotStates = boxes.map((box) =>
                getBoxState(
                  selectedDate,
                  box.id,
                  start,
                  end,
                  maintenance,
                  reservations
                )
              );
              const freeCount = slotStates.filter((state) => state === "available").length;

              return (
                <article className="booking-hour" key={start}>
                  <div className="booking-hour__header">
                    <time>{start}–{end}</time>
                    <span>{freeCount} / 12 libres</span>
                  </div>
                  <div className="booking-hour__sides">
                    {(["A", "B"] as const).map((side) => (
                      <div className="booking-side" key={side}>
                        <span className="booking-side__label">Lado {side}</span>
                        <div className="booking-side__boxes">
                          {boxes
                            .filter((box) => box.side === side)
                            .map((box) => {
                              const state = getBoxState(
                                selectedDate,
                                box.id,
                                start,
                                end,
                                maintenance,
                                reservations
                              );
                              const playerUsername = getBoxPlayerUsername(
                                selectedDate,
                                box.id,
                                start,
                                end,
                                reservations,
                                playerOptions
                              );
                              const boxDescription = playerUsername
                                ? `PC ${box.id}: ${playerUsername}`
                                : `PC ${box.id}: ${boxStateLabels[state]}`;
                              const isSelected = selectedBox?.boxId === box.id &&
                                selectedBox.startTime === start;
                              const isPastDate = selectedDate < effectiveToday;

                              return (
                                <button
                                  className={`booking-pc booking-pc--${state}${isSelected ? " is-selected" : ""}`}
                                  type="button"
                                  key={box.id}
                                  title={boxDescription}
                                  aria-label={`Lado ${side}, ${boxDescription}${playerUsername ? `, ${boxStateLabels[state]}` : ""}`}
                                  aria-pressed={isSelected}
                                  disabled={state !== "available" || isPastDate}
                                  onClick={() => openReservation(box.id, start)}
                                >
                                  {box.number}
                                </button>
                              );
                            })}
                        </div>
                      </div>
                    ))}
                  </div>
                </article>
              );
            })}
          </div>
          )}

            </div>
          </section>
        </div>,
        document.body
      )}
    </div>
  );
}