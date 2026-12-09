export type UserRole = "user" | "admin";

export type MockProfile = {
  id: string;
  username: string;
  fullName: string;
  phone: string;
  email: string;
  role: UserRole;
};

export type Platform = {
  id: string;
  name: string;
  isActive: boolean;
};

export type Game = {
  id: string;
  platformIds: readonly string[];
  title: string;
  tagline: string;
  genre: string;
  subgenre: string;
  teamFormats: readonly string[];
  averageMatchDuration: string;
  perspectives: readonly string[];
  learningCurve: "Baja" | "Media" | "Alta" | "Muy alta" | "Variable";
  officialTournaments: boolean;
  accessNote?: string;
  imagePath: string;
  isActive: boolean;
  isFeatured: boolean;
};

export type PricingTier = {
  playerCount: number;
  label: string;
  hourlyPriceArs: number;
  isFeatured: boolean;
};

export type GameFavorite = {
  profileId: string;
  gameId: string;
  createdAt: string;
};

export type PlaySession = {
  id: string;
  profileId: string;
  gameId: string;
  reservationId: string;
  date: string;
  durationMinutes: number;
  boxId: string;
};

export type PcBox = {
  id: string;
  side: "A" | "B";
  number: number;
};

export type BoxMaintenance = {
  id: string;
  date: string;
  startTime: string;
  endTime: string;
  boxIds: string[];
};

export type ReservationStatus =
  | "pending_payment"
  | "reserved"
  | "occupied"
  | "completed"
  | "cancelled";

export type PaymentMethod = "cash" | "transfer" | null;

export type Reservation = {
  id: string;
  date: string;
  startTime: string;
  endTime: string;
  durationHours: number;
  organizerProfileId: string;
  playerProfileIds: (string | null)[];
  boxIds: string[];
  gameIds?: readonly string[];
  status: ReservationStatus;
  paymentMethod: PaymentMethod;
  hourlyPriceArs: number;
  totalPriceArs: number;
  source: "online" | "admin";
};

export type MockDatabase = {
  profiles: readonly MockProfile[];
  platforms: readonly Platform[];
  games: readonly Game[];
  pricing: readonly PricingTier[];
  favorites: readonly GameFavorite[];
  playSessions: readonly PlaySession[];
  boxes: readonly PcBox[];
  maintenance: readonly BoxMaintenance[];
  reservations: readonly Reservation[];
  settings: {
    openingTime: string;
    closingTime: string;
    slotDurationMinutes: number;
    allowAdminExtraHours: boolean;
  };
};
