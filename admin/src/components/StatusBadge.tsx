import type { ReservationStatus } from "../types";

const STATUS_LABELS: Record<string, string> = {
  pending_payment: "Pago pendiente",
  reserved: "Reservada",
  occupied: "En curso",
  completed: "Completada",
  cancelled: "Cancelada",
};

const PAYMENT_LABELS: Record<string, string> = {
  pending: "Pago pendiente",
  approved: "Aprobado",
  rejected: "Rechazado",
  expired: "Vencido",
  refunded: "Reintegrado",
  partially_refunded: "Reintegro parcial",
};

export function statusLabel(status: ReservationStatus | string): string {
  return STATUS_LABELS[status] ?? status;
}

export function paymentLabel(status: string): string {
  return PAYMENT_LABELS[status] ?? status;
}

export function StatusBadge({ status }: { status: ReservationStatus | string }) {
  return (
    <span className={`badge badge--status-${status}`}>
      <span className="badge__dot" aria-hidden="true" />
      {statusLabel(status)}
    </span>
  );
}

export function PaymentBadge({ status }: { status: string }) {
  return <span className={`badge badge--pay-${status}`}>{paymentLabel(status)}</span>;
}