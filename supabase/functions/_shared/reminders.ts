// Session reminder calendar, shared by the scheduled sender and its tests.

export type ReminderKind = "j3" | "j1";

/** Days before the session on which each reminder leaves. */
export const REMINDER_DAYS: Record<ReminderKind, number> = { j3: 3, j1: 1 };

const dayNumber = (date: Date) => Math.floor(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()) / 86_400_000);

/** Reminder due on the day of `now` for a session held at `sessionDate`, counted in calendar days. */
export function reminderDue(sessionDate: Date, now: Date): ReminderKind | null {
  if (Number.isNaN(sessionDate.getTime()) || sessionDate.getTime() <= now.getTime()) return null;
  const days = dayNumber(sessionDate) - dayNumber(now);
  return (Object.keys(REMINDER_DAYS) as ReminderKind[]).find((kind) => REMINDER_DAYS[kind] === days) ?? null;
}

export const reminderLabel = (kind: ReminderKind) => (kind === "j1" ? "demain" : "dans 3 jours");
