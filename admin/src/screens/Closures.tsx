import { useState } from "react";
import type { ChangeEvent, FormEvent } from "react";
import {
  ApiError,
  createExpense,
  createExpenseCategory,
  deleteExpense,
  fetchClosuresMonth,
  fetchClosuresRange,
  fetchExpenseCategories,
  fetchExpenses,
  reorderExpenseCategories,
  updateExpense,
  updateExpenseCategory,
} from "../api";
import { EmptyState } from "../components/EmptyState";
import { FetchState } from "../components/FetchState";
import { KpiCard } from "../components/KpiCard";
import { Panel } from "../components/Panel";
import { money, shortDate, todayISO } from "../format";
import { useApi } from "../useApi";
import type { ClosuresPayload, Expense, ExpenseCategory, ExpenseInput } from "../types";

type Mode = "day" | "month";

function currentMonth(): string {
  return todayISO().slice(0, 7);
}

function monthRange(month: string): { from: string; to: string } {
  const [yearPart, monthPart] = month.split("-");
  const year = Number(yearPart);
  const monthIndex = Number(monthPart) - 1;
  if (!year || Number.isNaN(monthIndex) || monthIndex < 0 || monthIndex > 11) {
    const today = todayISO();
    return { from: today, to: today };
  }
  const pad = (value: number) => String(value).padStart(2, "0");
  const monthValue = pad(monthIndex + 1);
  const lastDay = new Date(year, monthIndex + 1, 0).getDate();
  return {
    from: `${year}-${monthValue}-01`,
    to: `${year}-${monthValue}-${pad(lastDay)}`,
  };
}

function errorMessage(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  return error instanceof Error ? error.message : String(error);
}

function ExpenseForm({
  expense,
  categories,
  defaultDate,
  onCancel,
  onSaved,
}: {
  expense: Expense | null;
  categories: ExpenseCategory[];
  defaultDate: string;
  onCancel: () => void;
  onSaved: () => void;
}) {
  const [date, setDate] = useState(expense?.date ?? defaultDate);
  const [categoryId, setCategoryId] = useState(expense?.category_id ?? categories[0]?.id ?? "");
  const [description, setDescription] = useState(expense?.description ?? "");
  const [amount, setAmount] = useState(expense ? String(expense.amount_ars) : "");
  const currentCategoryMissing =
    expense !== null && !categories.some((category) => category.id === expense.category_id);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setFields({});

    const parsedAmount = Number(amount);
    if (!Number.isFinite(parsedAmount) || parsedAmount < 0 || !Number.isInteger(parsedAmount)) {
      setFields({ amount_ars: "Ingresá un monto entero mayor o igual a 0." });
      return;
    }

    const payload: ExpenseInput = {
      date,
      category_id: categoryId,
      description: description.trim(),
      amount_ars: parsedAmount,
    };

    setSaving(true);
    try {
      if (expense) await updateExpense(expense.id, payload);
      else await createExpense(payload);
      onSaved();
    } catch (caught) {
      if (caught instanceof ApiError) setFields(caught.fields ?? {});
      setError(errorMessage(caught));
    } finally {
      setSaving(false);
    }
  }

  return (
    <form className="form expense-form" onSubmit={submit}>
      {error ? <div className="callout callout--error">{error}</div> : null}
      <div className="form-grid">
        <label className="form-field">
          <span className="form-field__label">Fecha</span>
          <input
            type="date"
            value={date}
            required
            onChange={(event: ChangeEvent<HTMLInputElement>) => setDate(event.target.value)}
          />
          {fields.date ? <span className="field-error">{fields.date}</span> : null}
        </label>
        <label className="form-field">
          <span className="form-field__label">Categoría</span>
          <select
            value={categoryId}
            required
            onChange={(event: ChangeEvent<HTMLSelectElement>) => setCategoryId(event.target.value)}
          >
            {categories.length === 0 ? <option value="">Sin categorías activas</option> : null}
            {currentCategoryMissing ? (
              <option value={expense.category_id}>{expense.category_name} (inactiva)</option>
            ) : null}
            {categories.map((category) => (
              <option key={category.id} value={category.id}>
                {category.name}
              </option>
            ))}
          </select>
          {fields.category_id ? <span className="field-error">{fields.category_id}</span> : null}
        </label>
        <label className="form-field">
          <span className="form-field__label">Descripción</span>
          <input
            type="text"
            value={description}
            maxLength={200}
            required
            onChange={(event: ChangeEvent<HTMLInputElement>) => setDescription(event.target.value)}
          />
          {fields.description ? <span className="field-error">{fields.description}</span> : null}
        </label>
        <label className="form-field">
          <span className="form-field__label">Monto (ARS)</span>
          <input
            type="number"
            min={0}
            step={1}
            inputMode="numeric"
            value={amount}
            required
            onChange={(event: ChangeEvent<HTMLInputElement>) => setAmount(event.target.value)}
          />
          {fields.amount_ars ? <span className="field-error">{fields.amount_ars}</span> : null}
        </label>
      </div>
      <div className="button-row">
        <button type="button" className="button button--sm" onClick={onCancel} disabled={saving}>
          Cancelar
        </button>
        <button
          type="submit"
          className="button button--sm button--primary"
          disabled={saving || categories.length === 0}
        >
          {saving ? "Guardando..." : expense ? "Guardar cambios" : "Agregar gasto"}
        </button>
      </div>
    </form>
  );
}

function ExpenseRow({
  expense,
  busy,
  onEdit,
  onDelete,
}: {
  expense: Expense;
  busy: boolean;
  onEdit: (expense: Expense) => void;
  onDelete: (expense: Expense) => void;
}) {
  return (
    <tr>
      <td className="table__nowrap">{shortDate(expense.date)}</td>
      <td>{expense.category_name}</td>
      <td className="table__secondary">{expense.description}</td>
      <td className="table__num table__nowrap">{money(expense.amount_ars)}</td>
      <td>
        <div className="contact-row__actions">
          <button
            type="button"
            className="button button--sm"
            disabled={busy}
            onClick={() => onEdit(expense)}
          >
            Editar
          </button>
          <button
            type="button"
            className="button button--sm button--danger"
            disabled={busy}
            onClick={() => onDelete(expense)}
          >
            Eliminar
          </button>
        </div>
      </td>
    </tr>
  );
}

function CategoryRow({
  category,
  index,
  total,
  busy,
  onMove,
  onToggle,
  onSaved,
}: {
  category: ExpenseCategory;
  index: number;
  total: number;
  busy: boolean;
  onMove: (id: string, direction: -1 | 1) => void;
  onToggle: () => void;
  onSaved: () => void;
}) {
  const [name, setName] = useState(category.name);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});
  const dirty = name.trim().length > 0 && name.trim() !== category.name;
  const isActive = category.is_active === 1;

  async function save() {
    setError(null);
    setFields({});
    setSaving(true);
    try {
      await updateExpenseCategory(category.id, { name: name.trim() });
      onSaved();
    } catch (caught) {
      if (caught instanceof ApiError) setFields(caught.fields ?? {});
      setError(errorMessage(caught));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="contact-row">
      <div className="contact-row__main">
        <div className="contact-row__heading">
          <input
            className="inline-input category-row__name"
            value={name}
            maxLength={60}
            aria-label={`Nombre de la categoría ${category.name}`}
            onChange={(event: ChangeEvent<HTMLInputElement>) => setName(event.target.value)}
          />
          <span className={"chip " + (isActive ? "chip--ok" : "chip--muted")}>
            {isActive ? "Activa" : "Inactiva"}
          </span>
        </div>
        {fields.name ? <span className="field-error">{fields.name}</span> : null}
        {error ? <div className="callout callout--error">{error}</div> : null}
      </div>
      <div className="contact-row__actions">
        <button
          type="button"
          className="icon-button"
          aria-label="Subir categoría"
          title="Subir categoría"
          disabled={index === 0 || busy}
          onClick={() => onMove(category.id, -1)}
        >
          ↑
        </button>
        <button
          type="button"
          className="icon-button"
          aria-label="Bajar categoría"
          title="Bajar categoría"
          disabled={index === total - 1 || busy}
          onClick={() => onMove(category.id, 1)}
        >
          ↓
        </button>
        <button
          type="button"
          className="button button--sm button--primary"
          disabled={!dirty || saving || busy}
          onClick={save}
        >
          {saving ? "Guardando..." : "Guardar"}
        </button>
        <button type="button" className="button button--sm" disabled={busy} onClick={onToggle}>
          {isActive ? "Desactivar" : "Activar"}
        </button>
      </div>
    </div>
  );
}

function CategoryAddForm({ onSaved }: { onSaved: () => void }) {
  const [name, setName] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setFields({});
    setSaving(true);
    try {
      await createExpenseCategory({ name: name.trim() });
      setName("");
      onSaved();
    } catch (caught) {
      if (caught instanceof ApiError) setFields(caught.fields ?? {});
      setError(errorMessage(caught));
    } finally {
      setSaving(false);
    }
  }

  return (
    <form className="form category-add" onSubmit={submit}>
      {error ? <div className="callout callout--error">{error}</div> : null}
      <div className="category-add__row">
        <input
          className="inline-input"
          placeholder="Nombre de la categoría"
          value={name}
          maxLength={60}
          required
          onChange={(event: ChangeEvent<HTMLInputElement>) => setName(event.target.value)}
        />
        <button
          type="submit"
          className="button button--sm button--primary"
          disabled={saving || name.trim().length === 0}
        >
          {saving ? "Agregando..." : "Agregar"}
        </button>
      </div>
      {fields.name ? <span className="field-error">{fields.name}</span> : null}
    </form>
  );
}

export function Closures() {
  const [mode, setMode] = useState<Mode>("day");
  const [day, setDay] = useState<string>(todayISO());
  const [month, setMonth] = useState<string>(currentMonth());
  const [reloadKey, setReloadKey] = useState(0);

  const range = mode === "day" ? { from: day, to: day } : monthRange(month);
  const from = range.from;
  const to = range.to;

  const closures = useApi<ClosuresPayload>(
    () => (mode === "month" ? fetchClosuresMonth(month) : fetchClosuresRange(day, day)),
    [mode, day, month, reloadKey]
  );
  const expensesState = useApi(() => fetchExpenses(from, to), [from, to, reloadKey]);
  const categoriesState = useApi(fetchExpenseCategories, [reloadKey]);

  const [expenseForm, setExpenseForm] = useState<{ expense: Expense | null } | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const categories = categoriesState.data ?? [];
  const activeCategories = categories.filter((category) => category.is_active === 1);
  const expenses = expensesState.data ?? [];
  const defaultExpenseDate =
    mode === "day"
      ? day
      : month === todayISO().slice(0, 7)
        ? todayISO()
        : `${month}-01`;

  function reload() {
    setReloadKey((value) => value + 1);
  }

  async function handleDeleteExpense(expense: Expense) {
    if (
      !window.confirm(
        `Eliminar el gasto "${expense.description}"? Esta acción es permanente y no se puede deshacer.`
      )
    ) {
      return;
    }
    setActionError(null);
    setBusyId(expense.id);
    try {
      await deleteExpense(expense.id);
      if (expenseForm?.expense?.id === expense.id) setExpenseForm(null);
      reload();
    } catch (caught) {
      setActionError(errorMessage(caught));
    } finally {
      setBusyId(null);
    }
  }

  async function handleMoveCategory(id: string, direction: -1 | 1) {
    const index = categories.findIndex((category) => category.id === id);
    const target = index + direction;
    if (index < 0 || target < 0 || target >= categories.length) return;
    const order = categories.map((category) => category.id);
    [order[index], order[target]] = [order[target], order[index]];
    setActionError(null);
    setBusyId(id);
    try {
      await reorderExpenseCategories(order);
      reload();
    } catch (caught) {
      setActionError(errorMessage(caught));
    } finally {
      setBusyId(null);
    }
  }

  async function handleToggleCategory(category: ExpenseCategory) {
    setActionError(null);
    setBusyId(category.id);
    try {
      await updateExpenseCategory(category.id, { is_active: category.is_active === 1 ? 0 : 1 });
      reload();
    } catch (caught) {
      setActionError(errorMessage(caught));
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="stack">
      <div className="callout callout--info">
        <b>Cierre de resumen.</b> Esta pantalla resume ingresos, gastos y neto del período: no
        incluye arqueo de caja ni bloquea turnos. Los ingresos cuentan solo reservas con pago
        aprobado, y el neto es ingresos cobrados menos gastos registrados.
      </div>

      {actionError ? <div className="callout callout--error">{actionError}</div> : null}

      <Panel
        title={mode === "day" ? "Cierre diario" : "Cierre mensual"}
        subtitle={
          mode === "day"
            ? `Resumen del ${shortDate(day)}`
            : `${shortDate(from)} a ${shortDate(to)}`
        }
        actions={
          <div className="segmented" role="group" aria-label="Modo de cierre">
            <button
              type="button"
              className={"segmented__button" + (mode === "day" ? " segmented__button--active" : "")}
              aria-pressed={mode === "day"}
              onClick={() => setMode("day")}
            >
              Día
            </button>
            <button
              type="button"
              className={
                "segmented__button" + (mode === "month" ? " segmented__button--active" : "")
              }
              aria-pressed={mode === "month"}
              onClick={() => setMode("month")}
            >
              Mes
            </button>
          </div>
        }
      >
        <div className="closures-controls">
          {mode === "day" ? (
            <>
              <label htmlFor="closure-day">Día</label>
              <input
                id="closure-day"
                type="date"
                className="date-control__input"
                value={day}
                onChange={(event: ChangeEvent<HTMLInputElement>) =>
                  setDay(event.target.value || todayISO())
                }
              />
            </>
          ) : (
            <>
              <label htmlFor="closure-month">Mes</label>
              <input
                id="closure-month"
                type="month"
                className="date-control__input"
                value={month}
                onChange={(event: ChangeEvent<HTMLInputElement>) =>
                  setMonth(event.target.value || currentMonth())
                }
              />
            </>
          )}
        </div>

        <FetchState loading={closures.loading} error={closures.error} />
        {closures.data ? (
          <div className="kpis">
            <KpiCard
              label="Ingresos cobrados"
              value={money(closures.data.revenue)}
              hint="Solo reservas con pago aprobado"
              tone="accent"
            />
            <KpiCard
              label="Gastos"
              value={money(closures.data.expenses)}
              hint="Egresos registrados en el período"
            />
            <KpiCard
              label="Neto"
              value={money(closures.data.net)}
              hint="Ingresos cobrados − gastos"
              tone={closures.data.net < 0 ? "warn" : "default"}
            />
          </div>
        ) : null}

        <p className="panel__note">
          Ingresos cobrados = reservas con pago aprobado del período. El neto descuenta los gastos
          registrados acá abajo.
        </p>
      </Panel>

      {mode === "month" ? (
        <Panel
          title="Detalle diario del mes"
          subtitle={`${shortDate(from)} a ${shortDate(to)}`}
        >
          <FetchState loading={closures.loading} error={closures.error} />
          {closures.data ? (
            closures.data.byDay.length === 0 ? (
              <EmptyState
                title="Sin movimientos en el mes"
                hint="Elegí otro mes o revisá las reservas del sitio público."
              />
            ) : (
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Fecha</th>
                      <th className="table__num">Cobradas</th>
                      <th className="table__num">Ingresos</th>
                      <th className="table__num">Gastos</th>
                      <th className="table__num">Neto</th>
                      <th className="table__num">Acción</th>
                    </tr>
                  </thead>
                  <tbody>
                    {closures.data.byDay.map((row) => (
                      <tr key={row.date}>
                        <td className="table__nowrap">{shortDate(row.date)}</td>
                        <td className="table__num">{row.reservations}</td>
                        <td className="table__num table__nowrap">{money(row.revenue)}</td>
                        <td className="table__num table__nowrap">{money(row.expenses)}</td>
                        <td
                          className={
                            "table__num table__nowrap" + (row.net < 0 ? " net-neg" : "")
                          }
                        >
                          {money(row.net)}
                        </td>
                        <td className="table__num">
                          <button
                            type="button"
                            className="button button--sm"
                            onClick={() => {
                              setDay(row.date);
                              setMode("day");
                            }}
                          >
                            Ver día
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )
          ) : null}
        </Panel>
      ) : (
        <Panel title="Detalle del día" subtitle={shortDate(day)}>
          <FetchState loading={closures.loading} error={closures.error} />
          {closures.data ? (
            <dl className="detail-grid">
              <div className="detail-cell">
                <dt>Cobradas</dt>
                <dd>{closures.data.reservations}</dd>
              </div>
              <div className="detail-cell">
                <dt>Pago pendiente</dt>
                <dd>{closures.data.pending}</dd>
              </div>
              <div className="detail-cell">
                <dt>Canceladas</dt>
                <dd>{closures.data.cancelled}</dd>
              </div>
              <div className="detail-cell">
                <dt>Neto del día</dt>
                <dd className={closures.data.net < 0 ? "net-neg" : "detail-amount"}>
                  {money(closures.data.net)}
                </dd>
              </div>
            </dl>
          ) : null}
        </Panel>
      )}

      <Panel
        title="Gastos"
        subtitle={
          expensesState.data
            ? `${expenses.length} ${expenses.length === 1 ? "gasto" : "gastos"} · ${shortDate(
                from
              )} a ${shortDate(to)}`
            : "Egresos del período"
        }
        actions={
          <button
            type="button"
            className="button button--primary button--sm"
            disabled={activeCategories.length === 0}
            onClick={() => setExpenseForm({ expense: null })}
          >
            <span className="button__plus">+</span> Agregar gasto
          </button>
        }
      >
        {expenseForm ? (
          <ExpenseForm
            key={expenseForm.expense?.id ?? "new"}
            expense={expenseForm.expense}
            categories={activeCategories}
            defaultDate={expenseForm.expense?.date ?? defaultExpenseDate}
            onCancel={() => setExpenseForm(null)}
            onSaved={() => {
              setExpenseForm(null);
              reload();
            }}
          />
        ) : null}

        {categoriesState.data && activeCategories.length === 0 ? (
          <div className="callout callout--info">
            No hay categorías activas. Creá o activá una categoría para poder cargar gastos.
          </div>
        ) : null}

        <FetchState loading={expensesState.loading} error={expensesState.error} />
        {expensesState.data ? (
          expenses.length === 0 ? (
            <EmptyState
              title="Sin gastos en el período"
              hint="Agregá un gasto con el botón de arriba para descontarlo del neto."
            />
          ) : (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Fecha</th>
                    <th>Categoría</th>
                    <th>Descripción</th>
                    <th className="table__num">Monto</th>
                    <th className="table__num">Acciones</th>
                  </tr>
                </thead>
                <tbody>
                  {expenses.map((expense) => (
                    <ExpenseRow
                      key={expense.id}
                      expense={expense}
                      busy={busyId === expense.id}
                      onEdit={(target) => setExpenseForm({ expense: target })}
                      onDelete={handleDeleteExpense}
                    />
                  ))}
                </tbody>
              </table>
            </div>
          )
        ) : null}
        <p className="panel__note">
          Eliminar un gasto es permanente. El neto del período se actualiza al guardar, editar o
          borrar.
        </p>
      </Panel>

      <Panel
        title="Categorías de gastos"
        subtitle="Orden y estado · se usan en el formulario de gastos"
      >
        <CategoryAddForm onSaved={reload} />
        <FetchState loading={categoriesState.loading} error={categoriesState.error} />
        {categoriesState.data ? (
          categories.length === 0 ? (
            <EmptyState
              title="Sin categorías"
              hint="Agregá la primera categoría (por ejemplo: Insumos, Limpieza, Mantenimiento)."
            />
          ) : (
            <div className="contact-list">
              {categories.map((category, index) => (
                <CategoryRow
                  key={category.id}
                  category={category}
                  index={index}
                  total={categories.length}
                  busy={busyId !== null}
                  onMove={handleMoveCategory}
                  onToggle={() => handleToggleCategory(category)}
                  onSaved={reload}
                />
              ))}
            </div>
          )
        ) : null}
        <p className="panel__note">
          El orden define cómo aparecen en el formulario. Las categorías inactivas se conservan en
          los gastos ya cargados, pero no se ofrecen para nuevos gastos.
        </p>
      </Panel>
    </div>
  );
}
