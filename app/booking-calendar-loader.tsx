import { connection } from "next/server";
import BookingCalendar from "@/app/booking-calendar";
import { getCurrentProfile } from "@/lib/auth/session";
import { getCalendarData } from "@/lib/db/queries";

function getTodayInArgentina() {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Argentina/Buenos_Aires",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((item) => item.type === type)?.value ?? "";

  return `${part("year")}-${part("month")}-${part("day")}`;
}

export default async function BookingCalendarLoader({
  initialTeamSize,
}: {
  initialTeamSize?: number;
}) {
  await connection();
  const today = getTodayInArgentina();
  const profile = await getCurrentProfile();
  const viewer = profile
    ? { id: profile.id, username: profile.username, role: profile.role }
    : null;
  const canViewPastDays = viewer?.role === "admin";
  const calendar = await getCalendarData(today, canViewPastDays, viewer);

  return (
    <BookingCalendar
      today={today}
      canViewPastDays={canViewPastDays}
      viewer={viewer}
      initialTeamSize={initialTeamSize}
      {...calendar}
    />
  );
}
