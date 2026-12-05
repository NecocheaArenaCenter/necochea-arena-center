import { useState } from "react";
import { fetchClosuresMonth, fetchClosuresRange } from "../api";
import { EmptyState } from "../components/EmptyState";
import { FetchState } from "../components/FetchState";
import { KpiCard } from "../components/KpiCard";
import { Panel } from "../components/Panel";
import { money, shortDate, todayISO } from "../format";
import { useApi } from "../useApi";

function currentMonth(): string {
  return todayISO().slice(0, 7);
}

export function Closures() {
  const [day, setDay] = useState<string>(todayISO());
  const [month, setMonth] = useState<string>(currentMonth());
  const dayState = useApi(() => fetchClosuresRange(day, day), [day]);
  const monthState = useApi(() => fetchClosuresMonth(month), [month]);

  return (
    <div className="stack">
      <div className="callout callout--info">
        <b>Cierres de solo lectura.</b> No bloquean turnos ni guardan un cierre contable: son un
        reporte de importes devengados a partir de las reservas.
      </div>

      <div className="grid-2">
        <Panel title="Cierre diario" subtitle="Devengado del día seleccionado">
          <div className="closures-controls">
            <label htmlFor="closure-day">Día</label>
            <input
              id="closure-day"
              type="date"
              className="date-control__input"
              value={day}
              onChange={(event) => setDay(event.target.value || todayISO())}
            />
          </div>
          <FetchState loading={dayState.loading} error={dayState.error} />
          {dayState.data ? (
            <div className="kpis kpis--tight">
              <KpiCard
                label="Devengado"
                value={money(dayState.data.revenue)}
                hint="Reservas no canceladas"
                tone="accent"
              />
              <KpiCard
                label="Reservas"
                value={String(dayState.data.reservations)}
                hint={
                  dayState.data.pending > 0
                    ? dayState.data.pending + " con pago pendiente"
                    : "Sin pagos pendientes"
                }
              />
            </div>
          ) : null}
          <p className="panel__note">
            Devengado = suma de total_price_ars de reservas no canceladas. No implica cobro
            efectivo ni cierre de caja.
          </p>
        </Panel>

        <Panel title="Cierre mensual" subtitle="Devengado del mes seleccionado">
          <div className="closures-controls">
            <label htmlFor="closure-month">Mes</label>
            <input
              id="closure-month"
              type="month"
              className="date-control__input"
              value={month}
              onChange={(event) => setMonth(event.target.value || currentMonth())}
            />
          </div>
          <FetchState loading={monthState.loading} error={monthState.error} />
          {monthState.data ? (
            <div className="kpis kpis--tight">
              <KpiCard
                label="Devengado"
                value={money(monthState.data.revenue)}
                hint={"Días con movimiento: " + monthState.data.byDay.length}
                tone="accent"
              />
              <KpiCard
                label="Reservas"
                value={String(monthState.data.reservations)}
                hint={monthState.data.cancelled + " canceladas"}
              />
            </div>
          ) : null}
          <p className="panel__note">
            El mes suma los días del rango seleccionado. Los importes no descuentan gastos ni
            inversión.
          </p>
        </Panel>
      </div>

      <Panel
        title="Detalle diario del mes"
        subtitle={
          monthState.data
            ? monthState.data.from + " a " + monthState.data.to
            : "Sin datos para el mes seleccionado"
        }
      >
        <FetchState loading={monthState.loading} error={monthState.error} />
        {!monthState.loading && !monthState.error ? (
          (monthState.data?.byDay.length ?? 0) === 0 ? (
            <EmptyState
              title="Sin reservas en el mes"
              hint="Elegí otro mes o revisá las reservas del sitio público."
            />
          ) : (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Fecha</th>
                    <th className="table__num">Reservas</th>
                    <th className="table__num">Pago pendiente</th>
                    <th className="table__num">Canceladas</th>
                    <th className="table__num">Devengado</th>
                  </tr>
                </thead>
                <tbody>
                  {monthState.data?.byDay.map((row) => (
                    <tr key={row.date}>
                      <td className="table__nowrap">{shortDate(row.date)}</td>
                      <td className="table__num">{row.reservations}</td>
                      <td className="table__num">{row.pending}</td>
                      <td className="table__num">{row.cancelled}</td>
                      <td className="table__num table__nowrap">{money(row.revenue)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        ) : null}
      </Panel>

      <Panel title="Gastos e inversión" subtitle="Próximamente (requiere modelo 0006)">
        <div className="placeholder">
          <span className="chip chip--accent">Próximamente</span>
          <h3 className="placeholder__title">Gastos/Inversión: próximamente</h3>
          <p className="placeholder__text">
            El resultado neto del cierre requiere el modelo 0006 (gastos, inversiones y cierre
            diario). Por ahora esta pantalla solo muestra ingresos devengados de reservas y no
            calcula ganancia.
          </p>
        </div>
      </Panel>
    </div>
  );
}