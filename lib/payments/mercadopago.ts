/**
 * MercadoPago integration boundary. F1 only ships the interface plus a stub:
 * no real HTTP call is made and no credentials are read. The service calls this
 * hook AFTER the reservation transaction commits, matching the design.
 */
export type PreferenceInput = {
  reservationId: string;
  externalReference: string;
  amountArs: number;
  description: string;
  notificationUrl?: string;
  backUrls?: {
    success?: string;
    failure?: string;
    pending?: string;
  };
};

export type PreferenceResult = {
  preferenceId: string;
  initPoint: string;
};

export interface MercadoPagoGateway {
  createPreference(input: PreferenceInput): Promise<PreferenceResult>;
}

/**
 * Deterministic, side-effect-free stand-in. It returns a fake preference id and
 * an example.invalid init point so callers can exercise the post-commit branch
 * without touching the network.
 */
export const stubMercadoPagoGateway: MercadoPagoGateway = {
  async createPreference(input: PreferenceInput): Promise<PreferenceResult> {
    return {
      preferenceId: `stub-preference-${input.reservationId}`,
      initPoint: `https://example.invalid/mercadopago/checkout/${input.reservationId}`,
    };
  },
};
