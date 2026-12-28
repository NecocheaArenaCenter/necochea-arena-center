import { Fragment, useMemo, useState } from "react";
import { fetchBoxes, fetchReservationsRange, fetchSettings } from "../api";
import { EmptyState } from "../components/EmptyState";
import { FetchState } from "../components/FetchState";
import { Panel } from "../components/Panel";
import { ReservationMessagesModal } from "../components/ReservationMessagesModal";
import { PaymentBadge, StatusBadge } from "../components/StatusBadge";
import { longDate } from "../format";
import { ReservationDetailModal } from "./Reservations";
import { useApi } from "../useApi";
import { useDataVersion } from "../useDataVersion";
import type { BoxInfo, ReservationRow } from "../types";
import {
  CELL_STATUS_LABELS,
  WEEKDAYS,
  addDaysISO,
  buildTimeSlots,
  countReservationsByDate,
  crossesMidnight,
  monthCells,
  monthEndISO,
  monthLabel,
  monthStartISO,
  reservationsForDate,
  resolveDayCell,
  shiftMonthKeepingDay,
  todayArgentinaISO,
  type CalendarCell,
  type CalendarCellStatus,
  type TimeSlot,
} from "../calendar-utils";

const LEGEND: Array<{ status: CalendarCellStatus; label: string }> = [
  { status: "free", label: "Libre" },
  { status: "maintenance", label: "Mantenimiento" },
  { status: "pending_payment", label: "Pendiente de pago" },
  { status: "reserved", label: "Reservada" },
  { status: "occupied", label: "Ocupada" },
  { status: "completed", label: "Completada" },
  { status: "cancelled", label: "Cancelada (no ocupa PC)" },
];

const CELL_SHORT_LABELS: Record<CalendarCellStatus, string> = {
  free: "Libre",
  maintenance: "Mantenimiento",
  pending_payment: "Pend. pago",
  reserved: "Reservada",
  occupied: "Ocupada",
  completed: "Completada",
  cancelled: "Cancelada",
};

function playersText(count: number): string {
  if (count <= 0) return "";
  return count + " jugador" + (count === 1 ? "" : "es");
}

function CalendarDayCell({
  slot,
  box,
  cell,
  reservation,
}: {
  slot: TimeSlot;
  box: BoxInfo;
  cell: CalendarCell;
  reservation: ReservationRow | undefined;
}) {
  const players = reservation?.players.length ?? 0;
  const statusLabel = CELL_STATUS_LABELS[cell.status];
  const label =
    slot.start + "\u2013" + slot.end +
    " \u00b7 PC " + box.id +
    " \u00b7 " + statusLabel +
    (cell.organizer ? " \u00b7 @" + cell.organizer : "") +
    (players > 0 ? " \u00b7 " + playersText(players) : "");
  const className = "cal-cell cal-cell--" + cell.status;
  if (cell.status === "free") {
    return (
      <td className={className} title={label} aria-label={label}>
        <span className="cal-cell__free">Libre</span>
      </td>
    );
  }
  if (cell.status === "maintenance") {
    return (
      <td className={className} title={label} aria-label={label}>
        <span className="cal-cell__status">Mantenimiento</span>
      </td>
    );
  }
  return (
    <td className={className} title={label} aria-label={label}>
      <span className="cal-cell__organizer">@{cell.organizer}</span>
      <span className="cal-cell__status">
        {CELL_SHORT_LABELS[cell.status]}
        {players > 0 ? " \u00b7 " + players + " jug." : ""}
      </span>
    </td>
  );
}

export function Calendar() {
  const today = todayArgentinaISO();
  const [visibleMonth, setVisibleMonth] = useState(() => monthStartISO(today));
  const [selectedDate, setSelectedDate] = useState(today);
  const [selected, setSelected] = useState<ReservationRow | null>(null);
  const [messagesRow, setMessagesRow] = useState<ReservationRow | null>(null);
  const [refreshToken, setRefreshToken] = useState(0);

  // Auto-refresh pauses while a detail/messages modal is open, then resumes.
  const paused = selected !== null || messagesRow !== null;
  const dataTick = useDataVersion(paused);

  const monthFrom = visibleMonth;
  const monthTo = monthEndISO(visibleMonth);
  const monthState = useApi(
    () => fetchReservationsRange(monthFrom, monthTo),
    [monthFrom, monthTo, refreshToken, dataTick]
  );
  const boxesState = useApi(
    () => fetchBoxes(selectedDate),
    [selectedDate, refreshToken, dataTick]
  );
  const settingsState = useApi(fetchSettings, [refreshToken, dataTick]);

  const monthRows = useMemo(() => monthState.data ?? [], [monthState.data]);
  const counts = useMemo(() => countReservationsByDate(monthRows), [monthRows]);
  const dayRows = useMemo(
    () => reservationsForDate(monthRows, selectedDate),
    [monthRows, selectedDate]
  );
  const cells = useMemo(() => monthCells(visibleMonth), [visibleMonth]);
  const boxes = boxesState.data ?? [];
  const settings = settingsState.data;
  const slots = useMemo(
    () =>
      settings
        ? buildTimeSlots(
            settings.opening_time,
            settings.closing_time,
            settings.slot_duration_minutes
          )
        : [],
    [settings]
  );
  const boxGroups = useMemo(() => {
    const sorted = boxes
      .slice()
      .sort((left, right) =>
        left.side === right.side
          ? left.number - right.number
          : left.side.localeCompare(right.side)
      );
    return (["A", "B"] as const)
      .map((side) => ({
        side,
        label: "Lado " + side,
        boxes: sorted.filter((box) => box.side === side),
      }))
      .filter((group) => group.boxes.length > 0);
  }, [boxes]);
  const gridBoxes = useMemo(
    () => boxGroups.flatMap((group) => group.boxes),
    [boxGroups]
  );
  const reservationById = useMemo(
    () => new Map(dayRows.map((row) => [row.id, row])),
    [dayRows]
  );
  const maintenanceCount = boxes.reduce(
    (sum, box) => sum + box.maintenance.length,
    0
  );

  function refresh() {
    setRefreshToken((token) => token + 1);
  }

  function goToday() {
    const current = todayArgentinaISO();
    setVisibleMonth(monthStartISO(current));
    setSelectedDate(current);
  }

  function changeMonth(offset: number) {
    const next = shiftMonthKeepingDay(visibleMonth, selectedDate, offset);
    setVisibleMonth(next.month);
    setSelectedDate(next.selectedDate);
  }

  function selectDate(date: string) {
    setSelectedDate(date);
    setVisibleMonth(monthStartISO(date));
  }

  function moveDay(offset: number) {
    const next = addDaysISO(selectedDate, offset);
    setSelectedDate(next);
    setVisibleMonth(monthStartISO(next));
  }

  function handleChanged(updated: ReservationRow) {
    setSelected(updated);
    refresh();
  }

  const todayValue = todayArgentinaISO();
  const dayGridReady = !boxesState.loading && !settingsState.loading && !!settings;
  const dayGridError = boxesState.error ?? settingsState.error;

  return (
    <div className="stack">
      <Panel
        title="Calendario mensual"
        subtitle={
          monthLabel(visibleMonth) +
          " \u00b7 actividad por d\u00eda (reservas no canceladas)"
        }
        actions={
          <div className="cal-nav">
            <button
              type="button"
              className="button button--sm"
              onClick={() => changeMonth(-1)}
              aria-label="Mes anterior"
            >
              {"\u2039"} Mes anterior
            </button>
            <button type="button" className="button button--sm" onClick={goToday}>
              Hoy
            </button>
            <button
              type="button"
              className="button button--sm"
              onClick={() => changeMonth(1)}
              aria-label="Mes siguiente"
            >
              Mes siguiente {"\u203a"}
            </button>
          </div>
        }
      >
        <FetchState loading={monthState.loading} error={monthState.error} />
        {!monthState.loading && !monthState.error ? (
          <Fragment>
            <div
              className="cal-month"
              role="grid"
              aria-label={"Calendario de " + monthLabel(visibleMonth)}
            >
              <div className="cal-month__weekdays" role="row">
                {WEEKDAYS.map((day) => (
                  <span
                    key={day}
                    className="cal-month__weekday"
                    role="columnheader"
                  >
                    {day}
                  </span>
                ))}
              </div>
              <div className="cal-month__grid" role="rowgroup">
                {cells.map((date, index) => {
                  if (!date) {
                    return (
                      <span
                        key={"empty-" + index}
                        className="cal-month__empty"
                        aria-hidden="true"
                      />
                    );
                  }
                  const activity = counts[date];
                  const active = activity?.active ?? 0;
                  const cancelled = activity?.cancelled ?? 0;
                  const isToday = date === todayValue;
                  const isSelected = date === selectedDate;
                  const isPast = date < todayValue;
                  const dayNumber = Number(date.slice(8, 10));
                  const aria =
                    longDate(date) +
                    ": " +
                    active +
                    " reserva" +
                    (active === 1 ? "" : "s") +
                    (cancelled > 0
                      ? ", " +
                        cancelled +
                        " cancelada" +
                        (cancelled === 1 ? "" : "s")
                      : "");
                  const className =
                    "cal-day-btn" +
                    (isToday ? " is-today" : "") +
                    (isSelected ? " is-selected" : "") +
                    (isPast ? " is-past" : "");
                  return (
                    <button
                      type="button"
                      key={date}
                      className={className}
                      aria-pressed={isSelected}
                      aria-current={isToday ? "date" : undefined}
                      aria-label={aria}
                      onClick={() => selectDate(date)}
                    >
                      <span className="cal-day-btn__number">{dayNumber}</span>
                      {active > 0 ? (
                        <span className="cal-day-btn__count">
                          {active} reserva{active === 1 ? "" : "s"}
                        </span>
                      ) : cancelled > 0 ? (
                        <span className="cal-day-btn__count cal-day-btn__count--muted">
                          {cancelled} canc.
                        </span>
                      ) : null}
                      {isToday ? (
                        <span className="cal-day-btn__today" aria-hidden="true" />
                      ) : null}
                    </button>
                  );
                })}
              </div>
            </div>
            {monthRows.length === 0 ? (
              <p className="cal-empty-note" role="status">
                Sin reservas en este mes.
              </p>
            ) : null}
            <p className="panel__note">
              El contador muestra reservas no canceladas por d\u00eda. Pod\u00e9s
              navegar meses pasados y futuros; toc\u00e1 un d\u00eda para ver la
              grilla horaria.
            </p>
          </Fragment>
        ) : null}
      </Panel>

      <Panel
        title={"D\u00eda seleccionado"}
        subtitle={
          longDate(selectedDate) +
          " \u00b7 grilla de solo lectura (las acciones est\u00e1n en el detalle)"
        }
        actions={
          <div className="cal-nav">
            <button
              type="button"
              className="button button--sm"
              onClick={() => moveDay(-1)}
              aria-label="D\u00eda anterior"
            >
              {"\u2039"} D\u00eda anterior
            </button>
            <button
              type="button"
              className="button button--sm"
              onClick={() => moveDay(1)}
              aria-label="D\u00eda siguiente"
            >
              D\u00eda siguiente {"\u203a"}
            </button>
          </div>
        }
      >
        <FetchState loading={boxesState.loading || settingsState.loading} error={dayGridError} />
        {dayGridReady ? (
          <Fragment>
            <div className="cal-legend" aria-label="Referencias de estados">
              {LEGEND.map((item) => (
                <span className="legend__item" key={item.status}>
                  <span className={"cal-swatch cal-swatch--" + item.status} />
                  {item.label}
                </span>
              ))}
            </div>
            {maintenanceCount === 0 ? (
              <p className="cal-empty-note" role="status">
                Sin mantenimientos programados para esta fecha.
              </p>
            ) : (
              <p className="cal-empty-note" role="status">
                {maintenanceCount} bloque{maintenanceCount === 1 ? "" : "s"} de
                mantenimiento en la grilla.
              </p>
            )}
            {slots.length === 0 || gridBoxes.length === 0 ? (
              <EmptyState
                title="Sin grilla horaria"
                hint={
                  "Revis\u00e1 la configuraci\u00f3n de apertura, cierre y duraci\u00f3n de turnos."
                }
              />
            ) : (
              <div className="table-wrap cal-grid-wrap">
                <table className="cal-grid">
                  <thead>
                    <tr>
                      <th scope="col" className="cal-grid__corner">
                        Hora
                      </th>
                      {boxGroups.map((group) => (
                        <th
                          key={group.side}
                          scope="colgroup"
                          colSpan={group.boxes.length}
                          className="cal-grid__side"
                        >
                          {group.label}
                        </th>
                      ))}
                    </tr>
                    <tr>
                      <th scope="col" className="cal-grid__time">
                        Turno
                      </th>
                      {gridBoxes.map((box) => (
                        <th key={box.id} scope="col" className="cal-grid__box">
                          {box.id}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {slots.map((slot) => (
                      <tr key={slot.start}>
                        <th scope="row" className="cal-grid__time">
                          {slot.start}
                          {"\u2013"}
                          {slot.end}
                        </th>
                        {gridBoxes.map((box) => {
                          const cell = resolveDayCell(slot, box, dayRows);
                          return (
                            <CalendarDayCell
                              key={box.id}
                              slot={slot}
                              box={box}
                              cell={cell}
                              reservation={
                                cell.reservationId
                                  ? reservationById.get(cell.reservationId)
                                  : undefined
                              }
                            />
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Fragment>
        ) : null}

        <div className="cal-day-list">
          <h3 className="cal-day-list__title">
            Reservas del d\u00eda ({monthState.loading || monthState.error ? "-" : dayRows.length})
          </h3>
          <FetchState loading={monthState.loading} error={monthState.error} />
          {!monthState.loading && !monthState.error ? (
            dayRows.length === 0 ? (
              <EmptyState
                title="No hay reservas para esta fecha"
                hint={
                  "Prob\u00e1 con otro d\u00eda o cre\u00e1 una reserva desde la pantalla Reservas."
                }
              />
            ) : (
              <div className="table-wrap">
                <table className="table cal-day-table">
                  <thead>
                    <tr>
                      <th>Horario</th>
                      <th>PCs</th>
                      <th>Organizador</th>
                      <th>Estado</th>
                      <th>Pago</th>
                      <th>Acciones</th>
                    </tr>
                  </thead>
                  <tbody>
                    {dayRows.map((row) => (
                      <tr
                        key={row.id}
                        className={
                          "table__row--clickable" +
                          (row.status === "cancelled" ? " cal-day-row--cancelled" : "")
                        }
                        onClick={() => setSelected(row)}
                      >
                        <td className="table__nowrap">
                          <span className="table__primary">
                            {row.start_time} - {row.end_time}
                          </span>
                          {crossesMidnight(row) ? (
                            <span className="chip chip--warn cal-midnight">
                              cruza medianoche
                            </span>
                          ) : null}
                        </td>
                        <td className="table__nowrap">
                          {row.boxes.length > 0 ? row.boxes.join(", ") : "-"}
                        </td>
                        <td>
                          <span className="table__primary">@{row.organizer}</span>
                          <span className="table__secondary">
                            {row.organizer_name}
                          </span>
                        </td>
                        <td>
                          <StatusBadge status={row.status} />
                        </td>
                        <td>
                          <PaymentBadge status={row.payment_status} />
                        </td>
                        <td>
                          <div className="row-actions">
                            <button
                              type="button"
                              className="button button--sm"
                              onClick={(event) => {
                                event.stopPropagation();
                                setSelected(row);
                              }}
                            >
                              Detalle
                            </button>
                            <button
                              type="button"
                              className="button button--sm"
                              onClick={(event) => {
                                event.stopPropagation();
                                setMessagesRow(row);
                              }}
                            >
                              Mensajes
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )
          ) : null}
        </div>
      </Panel>

      {selected ? (
        <ReservationDetailModal
          row={selected}
          onClose={() => setSelected(null)}
          onChanged={handleChanged}
        />
      ) : null}

      {messagesRow ? (
        <ReservationMessagesModal
          row={messagesRow}
          onClose={() => setMessagesRow(null)}
        />
      ) : null}
    </div>
  );
}