import { useMemo, useState, type FormEvent } from "react";
import {
  ApiError,
  adjustBuffetStock,
  createBuffetProduct,
  createBuffetSale,
  fetchBuffetProducts,
  fetchBuffetReport,
  fetchBuffetSales,
  updateBuffetProduct,
  voidBuffetSale,
} from "../api";
import { EmptyState } from "../components/EmptyState";
import { FetchState } from "../components/FetchState";
import { KpiCard } from "../components/KpiCard";
import { Modal } from "../components/Modal";
import { Panel } from "../components/Panel";
import { money } from "../format";
import { useApi } from "../useApi";
import { useDataVersion } from "../useDataVersion";
import type {
  BuffetPaymentMethod,
  BuffetProduct,
  BuffetProductInput,
  BuffetReport,
  BuffetSale,
  BuffetStockInput,
  BuffetStockMode,
} from "../types";

type Tab = "sale" | "products" | "alerts" | "reports";

const TABS: { id: Tab; label: string }[] = [
  { id: "sale", label: "Venta rápida" },
  { id: "products", label: "Productos" },
  { id: "alerts", label: "Alertas" },
  { id: "reports", label: "Reportes" },
];

const PAYMENT_LABELS: Record<BuffetPaymentMethod, string> = {
  cash: "Efectivo",
  transfer: "Transferencia",
};

const STOCK_STATUS_LABELS: Record<string, string> = {
  ok: "OK",
  low: "Stock bajo",
  over: "Exceso de stock",
  out: "Sin stock",
};

const STOCK_MODES: { id: BuffetStockMode; label: string }[] = [
  { id: "purchase", label: "Compra" },
  { id: "adjustment", label: "Ajuste" },
  { id: "waste", label: "Descarte" },
];

function errorText(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  return error instanceof Error ? error.message : String(error);
}

function saleTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleTimeString("es-AR", { hour: "2-digit", minute: "2-digit" });
}

function StockStatusChip({ product }: { product: BuffetProduct }) {
  const className =
    product.stock_status === "out"
      ? "chip chip--danger"
      : product.stock_status === "low"
        ? "chip chip--warn"
        : product.stock_status === "over"
          ? "chip chip--accent"
          : "chip chip--ok";
  return (
    <span className={className}>
      {STOCK_STATUS_LABELS[product.stock_status] ?? product.stock_status}
    </span>
  );
}

function suggestedFromInputs(costRaw: string, marginRaw: string): number | null {
  const cost = costRaw.trim() === "" ? 0 : Number(costRaw);
  const margin = marginRaw.trim() === "" ? 0 : Number(marginRaw);
  if (!Number.isFinite(cost) || cost < 0 || !Number.isFinite(margin) || margin < 0) return null;
  return Math.max(0, Math.round(cost * (1 + margin / 100)));
}
function ProductFormModal({
  product,
  onClose,
  onSaved,
}: {
  product: BuffetProduct | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [name, setName] = useState(product?.name ?? "");
  const [category, setCategory] = useState(product?.category ?? "");
  const [barcode, setBarcode] = useState(product?.barcode ?? "");
  const [unit, setUnit] = useState(product?.unit ?? "");
  const [cost, setCost] = useState(product ? String(product.cost_price_ars) : "");
  const [margin, setMargin] = useState(product ? String(product.margin_percent) : "");
  const [salePrice, setSalePrice] = useState(product ? String(product.sale_price_ars) : "");
  const [minStock, setMinStock] = useState(product ? String(product.min_stock) : "0");
  const [maxStock, setMaxStock] = useState(
    product && product.max_stock !== null ? String(product.max_stock) : ""
  );
  const [initialStock, setInitialStock] = useState("0");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});
  const suggestedPreview = suggestedFromInputs(cost, margin);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setFields({});
    const trimmedName = name.trim();
    if (trimmedName.length === 0) {
      setFields({ name: "El nombre es obligatorio." });
      return;
    }
    const costValue = cost.trim() === "" ? 0 : Number(cost);
    if (!Number.isInteger(costValue) || costValue < 0) {
      setFields({ cost_price_ars: "El costo debe ser un entero mayor o igual a 0." });
      return;
    }
    const marginValue = margin.trim() === "" ? 0 : Number(margin);
    if (!Number.isFinite(marginValue) || marginValue < 0) {
      setFields({ margin_percent: "El margen debe ser un número mayor o igual a 0." });
      return;
    }
    const minValue = minStock.trim() === "" ? 0 : Number(minStock);
    if (!Number.isInteger(minValue) || minValue < 0) {
      setFields({ min_stock: "El stock mínimo debe ser un entero mayor o igual a 0." });
      return;
    }
    let maxValue: number | null = null;
    if (maxStock.trim() !== "") {
      const parsed = Number(maxStock);
      if (!Number.isInteger(parsed) || parsed < 0) {
        setFields({
          max_stock: "El stock máximo debe ser un entero mayor o igual a 0 o quedar vacío.",
        });
        return;
      }
      maxValue = parsed;
    }
    let saleValue: number | undefined;
    if (salePrice.trim() !== "") {
      const parsed = Number(salePrice);
      if (!Number.isInteger(parsed) || parsed < 0) {
        setFields({ sale_price_ars: "El precio de venta debe ser un entero mayor o igual a 0." });
        return;
      }
      saleValue = parsed;
    }
    let initialValue = 0;
    if (!product) {
      initialValue = initialStock.trim() === "" ? 0 : Number(initialStock);
      if (!Number.isInteger(initialValue) || initialValue < 0) {
        setFields({ initial_stock: "El stock inicial debe ser un entero mayor o igual a 0." });
        return;
      }
    }
    const payload: BuffetProductInput = {
      name: trimmedName,
      category: category.trim(),
      barcode: barcode.trim() === "" ? null : barcode.trim(),
      unit: unit.trim() === "" ? null : unit.trim(),
      cost_price_ars: costValue,
      margin_percent: marginValue,
      min_stock: minValue,
      max_stock: maxValue,
    };
    if (saleValue !== undefined) payload.sale_price_ars = saleValue;
    if (!product) payload.initial_stock = initialValue;
    setSaving(true);
    try {
      if (product) await updateBuffetProduct(product.id, payload);
      else await createBuffetProduct(payload);
      onSaved();
    } catch (caught) {
      if (caught instanceof ApiError) setFields(caught.fields ?? {});
      setError(errorText(caught));
    } finally {
      setSaving(false);
    }
  }
  return (
    <Modal
      title={product ? "Editar producto" : "Nuevo producto"}
      subtitle={
        product
          ? "Los cambios de precio aplican a ventas futuras · el stock se ajusta aparte"
          : "Producto del buffet · el stock inicial genera un movimiento inicial"
      }
      onClose={onClose}
      className="modal--wide"
    >
      <form className="form" onSubmit={submit}>
        {error ? (
          <div className="callout callout--error" role="alert">
            {error}
          </div>
        ) : null}
        <div className="form-grid">
          <label className="form-field">
            <span className="form-field__label">Nombre</span>
            <input
              type="text"
              value={name}
              maxLength={120}
              required
              aria-label="Nombre del producto"
              onChange={(event) => setName(event.target.value)}
            />
            {fields.name ? <span className="field-error">{fields.name}</span> : null}
          </label>
          <label className="form-field">
            <span className="form-field__label">Categoría</span>
            <input
              type="text"
              value={category}
              maxLength={60}
              placeholder="Ej. Bebidas, Snacks"
              aria-label="Categoría del producto"
              onChange={(event) => setCategory(event.target.value)}
            />
            {fields.category ? <span className="field-error">{fields.category}</span> : null}
          </label>
          <label className="form-field">
            <span className="form-field__label">Código de barras (opcional)</span>
            <input
              type="text"
              value={barcode}
              maxLength={64}
              aria-label="Código de barras"
              onChange={(event) => setBarcode(event.target.value)}
            />
            {fields.barcode ? <span className="field-error">{fields.barcode}</span> : null}
          </label>
          <label className="form-field">
            <span className="form-field__label">Unidad (opcional)</span>
            <input
              type="text"
              value={unit}
              maxLength={20}
              placeholder="Ej. unidad, lata, botella"
              aria-label="Unidad"
              onChange={(event) => setUnit(event.target.value)}
            />
            {fields.unit ? <span className="field-error">{fields.unit}</span> : null}
          </label>
          <label className="form-field">
            <span className="form-field__label">Costo (ARS)</span>
            <input
              type="number"
              min={0}
              step={1}
              inputMode="numeric"
              value={cost}
              aria-label="Costo en pesos"
              onChange={(event) => setCost(event.target.value)}
            />
            {fields.cost_price_ars ? (
              <span className="field-error">{fields.cost_price_ars}</span>
            ) : null}
          </label>
          <label className="form-field">
            <span className="form-field__label">Margen (%)</span>
            <input
              type="number"
              min={0}
              step="0.1"
              inputMode="decimal"
              value={margin}
              aria-label="Margen porcentual"
              onChange={(event) => setMargin(event.target.value)}
            />
            {fields.margin_percent ? (
              <span className="field-error">{fields.margin_percent}</span>
            ) : null}
          </label>
          <div className="form-field">
            <span className="form-field__label">Precio sugerido</span>
            <span className="buffet-suggested" aria-live="polite">
              {suggestedPreview !== null ? money(suggestedPreview) : "-"}
            </span>
            <button
              type="button"
              className="button button--sm button--ghost"
              disabled={suggestedPreview === null || saving}
              onClick={() => setSalePrice(String(suggestedPreview))}
            >
              Usar precio sugerido
            </button>
          </div>
          <label className="form-field">
            <span className="form-field__label">Precio de venta (ARS)</span>
            <input
              type="number"
              min={0}
              step={1}
              inputMode="numeric"
              value={salePrice}
              placeholder={suggestedPreview !== null ? String(suggestedPreview) : undefined}
              aria-label="Precio de venta en pesos"
              onChange={(event) => setSalePrice(event.target.value)}
            />
            <span className="form-hint">Editable. Si queda vacío se usa el precio sugerido.</span>
            {fields.sale_price_ars ? (
              <span className="field-error">{fields.sale_price_ars}</span>
            ) : null}
          </label>
          <label className="form-field">
            <span className="form-field__label">Stock mínimo</span>
            <input
              type="number"
              min={0}
              step={1}
              inputMode="numeric"
              value={minStock}
              aria-label="Stock mínimo"
              onChange={(event) => setMinStock(event.target.value)}
            />
            {fields.min_stock ? <span className="field-error">{fields.min_stock}</span> : null}
          </label>
          <label className="form-field">
            <span className="form-field__label">Stock máximo (opcional)</span>
            <input
              type="number"
              min={0}
              step={1}
              inputMode="numeric"
              value={maxStock}
              aria-label="Stock máximo"
              onChange={(event) => setMaxStock(event.target.value)}
            />
            {fields.max_stock ? <span className="field-error">{fields.max_stock}</span> : null}
          </label>
          {product ? (
            <div className="form-field">
              <span className="form-field__label">Stock actual</span>
              <span className="buffet-suggested">{product.stock_quantity}</span>
              <span className="form-hint">El stock se modifica con "Ajustar stock".</span>
              {fields.stock_quantity ? (
                <span className="field-error">{fields.stock_quantity}</span>
              ) : null}
            </div>
          ) : (
            <label className="form-field">
              <span className="form-field__label">Stock inicial</span>
              <input
                type="number"
                min={0}
                step={1}
                inputMode="numeric"
                value={initialStock}
                aria-label="Stock inicial"
                onChange={(event) => setInitialStock(event.target.value)}
              />
              <span className="form-hint">Si es mayor a 0 se registra un movimiento inicial.</span>
              {fields.initial_stock ? (
                <span className="field-error">{fields.initial_stock}</span>
              ) : null}
            </label>
          )}
        </div>
        <div className="button-row">
          <button type="button" className="button button--sm" onClick={onClose} disabled={saving}>
            Cancelar
          </button>
          <button type="submit" className="button button--sm button--primary" disabled={saving}>
            {saving ? "Guardando..." : product ? "Guardar cambios" : "Crear producto"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
function StockModal({
  product,
  onClose,
  onSaved,
}: {
  product: BuffetProduct;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [mode, setMode] = useState<BuffetStockMode>("purchase");
  const [quantity, setQuantity] = useState("");
  const [unitCost, setUnitCost] = useState("");
  const [newStock, setNewStock] = useState(String(product.stock_quantity));
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});

  function switchMode(next: BuffetStockMode) {
    setMode(next);
    setError(null);
    setFields({});
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setFields({});
    let payload: BuffetStockInput;
    if (mode === "purchase") {
      const qty = Number(quantity);
      if (!Number.isInteger(qty) || qty <= 0) {
        setFields({ quantity: "La cantidad debe ser un entero mayor a 0." });
        return;
      }
      payload = { mode: "purchase", quantity: qty };
      if (unitCost.trim() !== "") {
        const parsed = Number(unitCost);
        if (!Number.isInteger(parsed) || parsed < 0) {
          setFields({ unit_cost_ars: "El costo unitario debe ser un entero mayor o igual a 0." });
          return;
        }
        payload.unit_cost_ars = parsed;
      }
      if (reason.trim() !== "") payload.reason = reason.trim();
    } else if (mode === "adjustment") {
      const parsed = Number(newStock);
      if (!Number.isInteger(parsed) || parsed < 0) {
        setFields({ new_stock: "El stock nuevo debe ser un entero mayor o igual a 0." });
        return;
      }
      if (reason.trim() === "") {
        setFields({ reason: "El motivo es obligatorio para ajustar el stock." });
        return;
      }
      payload = { mode: "adjustment", new_stock: parsed, reason: reason.trim() };
    } else {
      const qty = Number(quantity);
      if (!Number.isInteger(qty) || qty <= 0) {
        setFields({ quantity: "La cantidad debe ser un entero mayor a 0." });
        return;
      }
      if (reason.trim() === "") {
        setFields({ reason: "El motivo es obligatorio para descartar stock." });
        return;
      }
      payload = { mode: "waste", quantity: qty, reason: reason.trim() };
    }
    setSaving(true);
    try {
      await adjustBuffetStock(product.id, payload);
      onSaved();
    } catch (caught) {
      if (caught instanceof ApiError) setFields(caught.fields ?? {});
      setError(errorText(caught));
    } finally {
      setSaving(false);
    }
  }
  return (
    <Modal
      title="Ajustar stock"
      subtitle={`${product.name} · stock actual ${product.stock_quantity}`}
      onClose={onClose}
    >
      <form className="form" onSubmit={submit}>
        {error ? (
          <div className="callout callout--error" role="alert">
            {error}
          </div>
        ) : null}
        <div className="segmented" role="group" aria-label="Tipo de movimiento de stock">
          {STOCK_MODES.map((item) => (
            <button
              key={item.id}
              type="button"
              className={"segmented__button" + (mode === item.id ? " segmented__button--active" : "")}
              aria-pressed={mode === item.id}
              onClick={() => switchMode(item.id)}
            >
              {item.label}
            </button>
          ))}
        </div>
        <div className="form-grid">
          {mode === "adjustment" ? (
            <label className="form-field">
              <span className="form-field__label">Stock nuevo (absoluto)</span>
              <input
                type="number"
                min={0}
                step={1}
                inputMode="numeric"
                value={newStock}
                aria-label="Stock nuevo"
                onChange={(event) => setNewStock(event.target.value)}
              />
              <span className="form-hint">Reemplaza el stock actual ({product.stock_quantity}).</span>
              {fields.new_stock ? <span className="field-error">{fields.new_stock}</span> : null}
            </label>
          ) : (
            <label className="form-field">
              <span className="form-field__label">Cantidad</span>
              <input
                type="number"
                min={1}
                step={1}
                inputMode="numeric"
                value={quantity}
                aria-label="Cantidad"
                onChange={(event) => setQuantity(event.target.value)}
              />
              {fields.quantity ? <span className="field-error">{fields.quantity}</span> : null}
            </label>
          )}
          {mode === "purchase" ? (
            <label className="form-field">
              <span className="form-field__label">Costo unitario (opcional)</span>
              <input
                type="number"
                min={0}
                step={1}
                inputMode="numeric"
                value={unitCost}
                placeholder={String(product.cost_price_ars)}
                aria-label="Costo unitario de compra"
                onChange={(event) => setUnitCost(event.target.value)}
              />
              <span className="form-hint">Si lo completás, actualiza el costo del producto.</span>
              {fields.unit_cost_ars ? (
                <span className="field-error">{fields.unit_cost_ars}</span>
              ) : null}
            </label>
          ) : null}
          <label className="form-field">
            <span className="form-field__label">
              Motivo{mode === "purchase" ? " (opcional)" : ""}
            </span>
            <input
              type="text"
              value={reason}
              maxLength={200}
              aria-label="Motivo del movimiento"
              onChange={(event) => setReason(event.target.value)}
            />
            {fields.reason ? <span className="field-error">{fields.reason}</span> : null}
          </label>
        </div>
        {fields.mode ? <span className="field-error">{fields.mode}</span> : null}
        <div className="button-row">
          <button type="button" className="button button--sm" onClick={onClose} disabled={saving}>
            Cancelar
          </button>
          <button type="submit" className="button button--sm button--primary" disabled={saving}>
            {saving ? "Guardando..." : "Registrar movimiento"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
function VoidSaleModal({
  sale,
  onClose,
  onSaved,
}: {
  sale: BuffetSale;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function confirm() {
    setSaving(true);
    setError(null);
    try {
      await voidBuffetSale(sale.id, reason.trim() === "" ? undefined : reason.trim());
      onSaved();
    } catch (caught) {
      setError(errorText(caught));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      title="Anular venta"
      subtitle={`${money(sale.total_ars)} · ${PAYMENT_LABELS[sale.payment_method]} · ${saleTime(sale.sold_at)}`}
      onClose={onClose}
    >
      <div className="form">
        {error ? (
          <div className="callout callout--error" role="alert">
            {error}
          </div>
        ) : null}
        <p className="panel__note">
          Se devuelve el stock de todos los productos de la venta y se registra un movimiento de
          anulación. La venta anulada deja de contar en reportes y velocidad de venta.
        </p>
        <label className="form-field">
          <span className="form-field__label">Motivo (opcional)</span>
          <input
            type="text"
            value={reason}
            maxLength={200}
            aria-label="Motivo de anulación"
            placeholder="Ej. cobro duplicado, error de carga"
            onChange={(event) => setReason(event.target.value)}
          />
        </label>
        <div className="button-row">
          <button type="button" className="button button--sm" onClick={onClose} disabled={saving}>
            Cancelar
          </button>
          <button
            type="button"
            className="button button--sm button--danger"
            onClick={confirm}
            disabled={saving}
          >
            {saving ? "Anulando..." : "Confirmar anulación"}
          </button>
        </div>
      </div>
    </Modal>
  );
}
function QuickSale({
  products,
  sales,
  onChanged,
}: {
  products: BuffetProduct[];
  sales: BuffetSale[];
  onChanged: () => void;
}) {
  const [search, setSearch] = useState("");
  const [barcodeInput, setBarcodeInput] = useState("");
  const [barcodeError, setBarcodeError] = useState<string | null>(null);
  const [cart, setCart] = useState<Record<string, number>>({});
  const [paymentMethod, setPaymentMethod] = useState<BuffetPaymentMethod>("cash");
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [voidTarget, setVoidTarget] = useState<BuffetSale | null>(null);

  const activeProducts = useMemo(
    () => products.filter((product) => product.is_active === 1),
    [products]
  );
  const query = search.trim().toLowerCase();
  const filteredProducts = useMemo(() => {
    if (query.length === 0) return activeProducts;
    return activeProducts.filter((product) => {
      return (
        product.name.toLowerCase().includes(query) ||
        product.category.toLowerCase().includes(query) ||
        (product.barcode ?? "").toLowerCase().includes(query)
      );
    });
  }, [activeProducts, query]);

  const cartLines = useMemo(() => {
    const lines: { product: BuffetProduct; quantity: number }[] = [];
    for (const [productId, quantity] of Object.entries(cart)) {
      const product = products.find((item) => item.id === productId);
      if (product && quantity > 0) lines.push({ product, quantity });
    }
    return lines;
  }, [cart, products]);
  const cartTotal = cartLines.reduce(
    (sum, line) => sum + line.product.sale_price_ars * line.quantity,
    0
  );

  function addToCart(product: BuffetProduct): boolean {
    const available = product.stock_quantity;
    if (available <= 0) {
      setError(`"${product.name}" no tiene stock disponible.`);
      return false;
    }
    const current = cart[product.id] ?? 0;
    if (current + 1 > available) {
      setError(`Stock insuficiente para "${product.name}": disponible ${available}.`);
      return false;
    }
    setCart((previous) => ({ ...previous, [product.id]: (previous[product.id] ?? 0) + 1 }));
    setError(null);
    setSuccess(null);
    return true;
  }

  function setQuantity(product: BuffetProduct, quantity: number) {
    if (quantity <= 0) {
      removeFromCart(product.id);
      return;
    }
    if (quantity > product.stock_quantity) {
      setError(`Stock insuficiente para "${product.name}": disponible ${product.stock_quantity}.`);
      return;
    }
    setCart((previous) => ({ ...previous, [product.id]: quantity }));
  }

  function removeFromCart(productId: string) {
    setCart((previous) => {
      const next = { ...previous };
      delete next[productId];
      return next;
    });
  }
  function handleBarcodeSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const code = barcodeInput.trim();
    setBarcodeError(null);
    if (code.length === 0) return;
    const match = activeProducts.find(
      (product) => product.barcode !== null && product.barcode.toLowerCase() === code.toLowerCase()
    );
    if (!match) {
      setBarcodeError(`No se encontró un producto activo con el código "${code}".`);
      return;
    }
    if (addToCart(match)) setBarcodeInput("");
  }

  async function confirmSale() {
    if (cartLines.length === 0) {
      setError("Agregá al menos un producto.");
      return;
    }
    setSaving(true);
    setError(null);
    setSuccess(null);
    try {
      const sale = await createBuffetSale({
        items: cartLines.map((line) => ({ product_id: line.product.id, quantity: line.quantity })),
        payment_method: paymentMethod,
        ...(notes.trim() !== "" ? { notes: notes.trim() } : {}),
      });
      setCart({});
      setNotes("");
      setPaymentMethod("cash");
      setSuccess(
        `Venta registrada: ${money(sale.total_ars)} (${PAYMENT_LABELS[sale.payment_method]})`
      );
      onChanged();
    } catch (caught) {
      setError(errorText(caught));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="stack">
      <div className="grid-2 buffet-sale-grid">
        <Panel title="Productos" subtitle="Buscá por nombre, categoría o código de barras">
          <form className="buffet-barcode" onSubmit={handleBarcodeSubmit}>
            <label className="form-field">
              <span className="form-field__label">Código de barras</span>
              <input
                type="text"
                value={barcodeInput}
                aria-label="Código de barras"
                placeholder="Escaneá o escribí el código y presioná Enter"
                onChange={(event) => setBarcodeInput(event.target.value)}
              />
            </label>
            <button type="submit" className="button button--sm">
              Agregar por código
            </button>
          </form>
          {barcodeError ? (
            <p className="field-error" role="alert">
              {barcodeError}
            </p>
          ) : null}
          <label className="form-field buffet-search">
            <span className="form-field__label">Buscar producto</span>
            <input
              type="search"
              value={search}
              aria-label="Buscar producto"
              placeholder="Nombre, categoría o código"
              onChange={(event) => setSearch(event.target.value)}
            />
          </label>
          {filteredProducts.length === 0 ? (
            <EmptyState
              title="Sin productos"
              hint={
                activeProducts.length === 0
                  ? "Creá productos en la pestaña Productos."
                  : "Probá con otro nombre, categoría o código."
              }
            />
          ) : (
            <ul className="buffet-product-picker">
              {filteredProducts.map((product) => {
                const inCart = cart[product.id] ?? 0;
                const disabled =
                  product.stock_quantity <= 0 || inCart >= product.stock_quantity;
                return (
                  <li key={product.id} className="buffet-product-picker__item">
                    <div className="buffet-product-picker__info">
                      <span className="table__primary">{product.name}</span>
                      <span className="table__secondary">
                        {[product.category, product.barcode, product.unit]
                          .filter((value) => value !== null && value !== "")
                          .join(" · ") || "Sin categoría"}
                      </span>
                      <span className="buffet-product-picker__meta">
                        {money(product.sale_price_ars)} · Stock: {product.stock_quantity}
                        {product.stock_status !== "ok"
                          ? " · " + (STOCK_STATUS_LABELS[product.stock_status] ?? product.stock_status)
                          : ""}
                        {inCart > 0 ? " · En carrito: " + inCart : ""}
                      </span>
                    </div>
                    <button
                      type="button"
                      className="button button--sm button--primary"
                      disabled={disabled}
                      aria-label={`Agregar ${product.name} a la venta`}
                      onClick={() => addToCart(product)}
                    >
                      {product.stock_quantity <= 0 ? "Sin stock" : "Agregar"}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </Panel>
        <Panel title="Carrito" subtitle="Una venta por vez · un método de pago">
          {cartLines.length === 0 ? (
            <EmptyState
              title="Carrito vacío"
              hint="Agregá productos desde la lista o por código de barras."
            />
          ) : (
            <ul className="buffet-cart">
              {cartLines.map(({ product, quantity }) => (
                <li key={product.id} className="buffet-cart__line">
                  <div className="buffet-cart__main">
                    <span className="table__primary">{product.name}</span>
                    <span className="table__secondary">
                      {money(product.sale_price_ars)} c/u · subtotal{" "}
                      {money(product.sale_price_ars * quantity)}
                    </span>
                  </div>
                  <div className="buffet-cart__controls">
                    <button
                      type="button"
                      className="icon-button"
                      aria-label={`Restar una unidad de ${product.name}`}
                      disabled={quantity <= 1}
                      onClick={() => setQuantity(product, quantity - 1)}
                    >
                      -
                    </button>
                    <span className="buffet-cart__qty" aria-label={`Cantidad de ${product.name}`}>
                      {quantity}
                    </span>
                    <button
                      type="button"
                      className="icon-button"
                      aria-label={`Sumar una unidad de ${product.name}`}
                      disabled={quantity >= product.stock_quantity}
                      onClick={() => addToCart(product)}
                    >
                      +
                    </button>
                    <button
                      type="button"
                      className="button button--sm button--ghost"
                      aria-label={`Quitar ${product.name} de la venta`}
                      onClick={() => removeFromCart(product.id)}
                    >
                      Quitar
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}

          <div className="buffet-checkout">
            <div className="form-field">
              <span className="form-field__label" id="buffet-payment-label">
                Método de pago
              </span>
              <div className="segmented" role="group" aria-labelledby="buffet-payment-label">
                <button
                  type="button"
                  className={
                    "segmented__button" + (paymentMethod === "cash" ? " segmented__button--active" : "")
                  }
                  aria-pressed={paymentMethod === "cash"}
                  onClick={() => setPaymentMethod("cash")}
                >
                  Efectivo
                </button>
                <button
                  type="button"
                  className={
                    "segmented__button" +
                    (paymentMethod === "transfer" ? " segmented__button--active" : "")
                  }
                  aria-pressed={paymentMethod === "transfer"}
                  onClick={() => setPaymentMethod("transfer")}
                >
                  Transferencia
                </button>
              </div>
            </div>
            <label className="form-field">
              <span className="form-field__label">Notas (opcional)</span>
              <textarea
                value={notes}
                maxLength={500}
                aria-label="Notas de la venta"
                onChange={(event) => setNotes(event.target.value)}
              />
            </label>
            <div className="buffet-total">
              <span>Total</span>
              <strong>{money(cartTotal)}</strong>
            </div>
            {error ? (
              <div className="callout callout--error" role="alert">
                {error}
              </div>
            ) : null}
            {success ? (
              <div className="callout callout--success" role="status">
                {success}
              </div>
            ) : null}
            <button
              type="button"
              className="button button--primary"
              disabled={saving || cartLines.length === 0}
              onClick={confirmSale}
            >
              {saving ? "Registrando..." : "Confirmar venta"}
            </button>
          </div>
        </Panel>
      </div>

      <Panel
        title="Ventas de hoy"
        subtitle="Últimas ventas del día (hora Argentina) · anular devuelve el stock"
        actions={<span className="chip chip--muted">{sales.length} ventas</span>}
      >
        {sales.length === 0 ? (
          <EmptyState title="Sin ventas hoy" hint="Las ventas confirmadas aparecen acá." />
        ) : (
          <ul className="buffet-sales">
            {sales.map((sale) => (
              <li
                key={sale.id}
                className={
                  "buffet-sale" + (sale.status === "voided" ? " buffet-sale--voided" : "")
                }
              >
                <div className="buffet-sale__head">
                  <div className="buffet-sale__meta">
                    <span className="buffet-sale__time">{saleTime(sale.sold_at)}</span>
                    <span className="chip chip--muted">{PAYMENT_LABELS[sale.payment_method]}</span>
                    {sale.status === "voided" ? (
                      <span className="chip chip--danger">Anulada</span>
                    ) : null}
                  </div>
                  <strong>{money(sale.total_ars)}</strong>
                </div>
                <ul className="buffet-sale__items">
                  {sale.items.map((item) => (
                    <li key={item.id}>
                      <span>
                        {item.quantity} x {item.product_name}
                      </span>
                      <span>{money(item.subtotal_ars)}</span>
                    </li>
                  ))}
                </ul>
                {sale.notes ? <p className="buffet-sale__notes">Notas: {sale.notes}</p> : null}
                {sale.status === "voided" ? (
                  <p className="buffet-sale__void">
                    Anulada {sale.voided_at ? saleTime(sale.voided_at) : ""}
                    {sale.void_reason ? ` · ${sale.void_reason}` : ""}
                  </p>
                ) : (
                  <button
                    type="button"
                    className="button button--sm button--danger"
                    aria-label={`Anular venta de ${money(sale.total_ars)}`}
                    onClick={() => setVoidTarget(sale)}
                  >
                    Anular venta
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </Panel>

      {voidTarget ? (
        <VoidSaleModal
          sale={voidTarget}
          onClose={() => setVoidTarget(null)}
          onSaved={() => {
            setVoidTarget(null);
            setSuccess("Venta anulada. Se devolvió el stock.");
            onChanged();
          }}
        />
      ) : null}
    </div>
  );
}

function AlertList({ products, empty }: { products: BuffetProduct[]; empty: string }) {
  if (products.length === 0) return <EmptyState title={empty} />;
  return (
    <ul className="buffet-alert-list">
      {products.map((product) => (
        <li key={product.id} className="buffet-alert-list__item">
          <span className="table__primary">{product.name}</span>
          <span className="table__secondary">
            Stock {product.stock_quantity} · mín {product.min_stock}
            {product.max_stock !== null ? ` · máx ${product.max_stock}` : ""}
            {product.days_cover !== null ? ` · cobertura ${product.days_cover} días` : ""} · 30d{" "}
            {product.units_sold_30d}
          </span>
        </li>
      ))}
    </ul>
  );
}
function AlertsTab({ report }: { report: BuffetReport | null }) {
  if (!report) return null;
  return (
    <div className="stack">
      <div className="callout callout--info">
        Alertas calculadas sobre productos activos y ventas completas de los últimos 30 días (hora
        Argentina). La compra sugerida usa: ceil(promedio diario x 30 + stock mínimo - stock).
      </div>
      <div className="grid-2">
        <Panel title="Sin stock" subtitle="Productos activos con stock en 0">
          <AlertList products={report.alerts.out_of_stock} empty="Sin productos agotados." />
        </Panel>
        <Panel title="Stock bajo" subtitle="Stock en o por debajo del mínimo">
          <AlertList products={report.alerts.low_stock} empty="Ningún producto en stock bajo." />
        </Panel>
      </div>
      <div className="grid-2">
        <Panel
          title="Exceso de stock"
          subtitle="Stock en o por encima del máximo o cobertura mayor a 60 días"
        >
          <AlertList products={report.alerts.overstock} empty="Sin excesos de stock." />
        </Panel>
        <Panel
          title="Compras sugeridas"
          subtitle="Sugerido = ceil(promedio diario x 30 + mínimo - stock)"
        >
          {report.suggested_purchases.length === 0 ? (
            <EmptyState
              title="Sin compras sugeridas"
              hint="Hay stock suficiente para la velocidad de venta actual."
            />
          ) : (
            <ul className="buffet-alert-list">
              {report.suggested_purchases.map((product) => (
                <li key={product.id} className="buffet-alert-list__item">
                  <span className="table__primary">{product.name}</span>
                  <span className="table__secondary">
                    Stock {product.stock_quantity} · mín {product.min_stock} · vendidos 30d{" "}
                    {product.units_sold_30d} · prom/día {product.avg_daily_sales.toFixed(2)}
                    {product.days_cover !== null ? ` · cobertura ${product.days_cover} días` : ""}
                  </span>
                  <strong>Comprar {product.suggested_purchase}</strong>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>
    </div>
  );
}
function ReportsTab({
  reportToday,
  reportMonth,
}: {
  reportToday: BuffetReport | null;
  reportMonth: BuffetReport | null;
}) {
  return (
    <div className="stack">
      <div className="callout callout--info">
        <b>Reporte Buffet separado de Cierres.</b> Las ventas, costos y ganancias del buffet no se
        integran a los ingresos ni gastos de Cierres. Solo cuentan ventas completas; las anuladas se
        excluyen. El inventario incluye solo productos activos.
      </div>
      {reportToday ? (
        <div className="kpis">
          <KpiCard
            label="Ventas hoy"
            value={String(reportToday.sales_count)}
            hint={money(reportToday.revenue_ars)}
          />
          <KpiCard
            label="Ingresos hoy"
            value={money(reportToday.revenue_ars)}
            hint={`Costo ${money(reportToday.cost_ars)}`}
          />
          <KpiCard
            label="Ganancia bruta hoy"
            value={money(reportToday.gross_profit_ars)}
            hint="Ingresos - costo"
            tone={reportToday.gross_profit_ars >= 0 ? "accent" : "warn"}
          />
          <KpiCard
            label="Inventario (venta)"
            value={money(reportToday.inventory.value_sale_ars)}
            hint={`Costo ${money(reportToday.inventory.value_cost_ars)} · ${reportToday.inventory.active_products} productos activos`}
          />
        </div>
      ) : null}
      {reportMonth ? (
        <div className="kpis">
          <KpiCard
            label="Ventas del mes"
            value={String(reportMonth.sales_count)}
            hint={money(reportMonth.revenue_ars)}
          />
          <KpiCard
            label="Ingresos del mes"
            value={money(reportMonth.revenue_ars)}
            hint={`Costo ${money(reportMonth.cost_ars)}`}
          />
          <KpiCard
            label="Ganancia bruta del mes"
            value={money(reportMonth.gross_profit_ars)}
            hint="Ingresos - costo"
            tone={reportMonth.gross_profit_ars >= 0 ? "accent" : "warn"}
          />
          <KpiCard
            label="Inventario (costo)"
            value={money(reportMonth.inventory.value_cost_ars)}
            hint={`Valor venta ${money(reportMonth.inventory.value_sale_ars)}`}
          />
        </div>
      ) : null}
      {reportMonth ? (
        <Panel
          title="Top productos del mes"
          subtitle={`${reportMonth.from} a ${reportMonth.to} · ordenado por ingresos`}
        >
          {reportMonth.top_products.length === 0 ? (
            <EmptyState
              title="Sin ventas en el mes"
              hint="Cuando haya ventas vas a ver el ranking."
            />
          ) : (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Producto</th>
                    <th className="table__num">Cantidad</th>
                    <th className="table__num">Ingresos</th>
                    <th className="table__num">Ganancia</th>
                  </tr>
                </thead>
                <tbody>
                  {reportMonth.top_products.map((item) => (
                    <tr key={item.product_id}>
                      <td className="table__primary">{item.product_name}</td>
                      <td className="table__num">{item.quantity}</td>
                      <td className="table__num">{money(item.revenue_ars)}</td>
                      <td className="table__num">{money(item.profit_ars)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Panel>
      ) : null}
    </div>
  );
}
export function Buffet() {
  const [tab, setTab] = useState<Tab>("sale");
  const [reloadKey, setReloadKey] = useState(0);
  const [productForm, setProductForm] = useState<{ product: BuffetProduct | null } | null>(null);
  const [stockProduct, setStockProduct] = useState<BuffetProduct | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const dataTick = useDataVersion(productForm !== null || stockProduct !== null);

  const productsState = useApi(() => fetchBuffetProducts(true), [reloadKey, dataTick]);
  const salesState = useApi(() => fetchBuffetSales(), [reloadKey, dataTick]);
  const reportTodayState = useApi(() => fetchBuffetReport("today"), [reloadKey, dataTick]);
  const reportMonthState = useApi(() => fetchBuffetReport("month"), [reloadKey, dataTick]);

  const products = productsState.data ?? [];
  const sales = salesState.data ?? [];
  const reportToday = reportTodayState.data;
  const reportMonth = reportMonthState.data;
  const activeCount = products.filter((product) => product.is_active === 1).length;
  const loading =
    productsState.loading &&
    salesState.loading &&
    reportTodayState.loading &&
    reportMonthState.loading;
  const loadError =
    productsState.error ?? salesState.error ?? reportTodayState.error ?? reportMonthState.error;

  function reload() {
    setReloadKey((value) => value + 1);
  }

  async function toggleActive(product: BuffetProduct) {
    const next = product.is_active === 1 ? 0 : 1;
    if (
      next === 0 &&
      !window.confirm(`Archivar "${product.name}"? No se va a poder vender hasta reactivarlo.`)
    ) {
      return;
    }
    setActionError(null);
    setBusyId(product.id);
    try {
      await updateBuffetProduct(product.id, { is_active: next === 1 ? 1 : 0 });
      setNotice(next === 1 ? "Producto reactivado." : "Producto archivado.");
      reload();
    } catch (caught) {
      setActionError(errorText(caught));
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="stack">
      <div className="buffet-toolbar">
        <div className="segmented" role="group" aria-label="Secciones de Buffet">
          {TABS.map((item) => (
            <button
              key={item.id}
              type="button"
              className={
                "segmented__button" + (tab === item.id ? " segmented__button--active" : "")
              }
              aria-pressed={tab === item.id}
              onClick={() => setTab(item.id)}
            >
              {item.label}
            </button>
          ))}
        </div>
        <span className="panel__note">Caja del buffet separada de Cierres</span>
      </div>
      {notice ? (
        <div className="callout callout--success" role="status">
          {notice}
        </div>
      ) : null}
      {actionError ? (
        <div className="callout callout--error" role="alert">
          {actionError}
        </div>
      ) : null}
      <FetchState loading={loading} error={loadError} />

      {tab === "sale" ? (
        <QuickSale
          products={products}
          sales={sales}
          onChanged={() => {
            setNotice(null);
            reload();
          }}
        />
      ) : null}

      {tab === "products" ? (
        <Panel
          title="Productos"
          subtitle={`${products.length} productos · ${activeCount} activos`}
          actions={
            <button
              type="button"
              className="button button--sm button--primary"
              onClick={() => setProductForm({ product: null })}
            >
              Nuevo producto
            </button>
          }
        >
          {products.length === 0 ? (
            <EmptyState
              title="Todavía no hay productos"
              hint="Creá el primer producto del buffet con su costo, margen y stock."
            />
          ) : (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Producto</th>
                    <th className="table__num">Costo</th>
                    <th className="table__num">Margen</th>
                    <th className="table__num">Precio</th>
                    <th className="table__num">Stock</th>
                    <th>Estado</th>
                    <th>Acciones</th>
                  </tr>
                </thead>
                <tbody>
                  {products.map((product) => (
                    <tr
                      key={product.id}
                      className={product.is_active === 0 ? "buffet-row--archived" : undefined}
                    >
                      <td>
                        <div className="table__primary">
                          {product.name}
                          {product.is_active === 0 ? " · archivado" : ""}
                        </div>
                        <div className="table__secondary">
                          {[product.category, product.barcode, product.unit]
                            .filter((value) => value !== null && value !== "")
                            .join(" · ") || "Sin categoría"}
                        </div>
                      </td>
                      <td className="table__num">{money(product.cost_price_ars)}</td>
                      <td className="table__num">
                        {product.margin_percent}%
                        {product.actual_margin_percent !== null ? (
                          <div className="table__secondary">
                            real {product.actual_margin_percent}%
                          </div>
                        ) : null}
                      </td>
                      <td className="table__num">
                        {money(product.sale_price_ars)}
                        <div className="table__secondary">
                          Sug. {money(product.suggested_price_ars)}
                        </div>
                      </td>
                      <td className="table__num">
                        {product.stock_quantity}
                        <div className="table__secondary">
                          mín {product.min_stock}
                          {product.max_stock !== null ? ` · máx ${product.max_stock}` : ""}
                        </div>
                      </td>
                      <td>
                        <StockStatusChip product={product} />
                      </td>
                      <td>
                        <div className="user-actions">
                          <button
                            type="button"
                            className="button button--sm button--ghost"
                            aria-label={`Editar ${product.name}`}
                            onClick={() => setProductForm({ product })}
                          >
                            Editar
                          </button>
                          <button
                            type="button"
                            className="button button--sm"
                            aria-label={`Ajustar stock de ${product.name}`}
                            onClick={() => setStockProduct(product)}
                          >
                            Ajustar stock
                          </button>
                          <button
                            type="button"
                            className="button button--sm"
                            aria-label={
                              product.is_active === 1
                                ? `Archivar ${product.name}`
                                : `Reactivar ${product.name}`
                            }
                            disabled={busyId === product.id}
                            onClick={() => toggleActive(product)}
                          >
                            {product.is_active === 1 ? "Archivar" : "Reactivar"}
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="panel__note">
            El precio sugerido se calcula como costo x (1 + margen / 100) redondeado a pesos. El
            precio de venta es editable y el costo se guarda como snapshot en cada venta.
          </p>
        </Panel>
      ) : null}

      {tab === "alerts" ? <AlertsTab report={reportToday} /> : null}

      {tab === "reports" ? (
        <ReportsTab reportToday={reportToday} reportMonth={reportMonth} />
      ) : null}

      {productForm ? (
        <ProductFormModal
          product={productForm.product}
          onClose={() => setProductForm(null)}
          onSaved={() => {
            const wasEdit = productForm.product !== null;
            setProductForm(null);
            setNotice(wasEdit ? "Producto actualizado." : "Producto creado.");
            reload();
          }}
        />
      ) : null}

      {stockProduct ? (
        <StockModal
          product={stockProduct}
          onClose={() => setStockProduct(null)}
          onSaved={() => {
            setStockProduct(null);
            setNotice("Stock actualizado.");
            reload();
          }}
        />
      ) : null}
    </div>
  );
}