/** NSE weekday session helpers (client- and server-safe). Holidays are not known here. */

const istParts = (now: Date) => {
  const ist = new Date(now.getTime() + 5.5 * 3600e3);
  return { minutes: ist.getUTCHours() * 60 + ist.getUTCMinutes(), weekday: ist.getUTCDay() };
};

/** True from 15:00 to 15:30 IST on weekdays, when a pre-close (3:15–3:25 PM) entry makes sense. */
export function inPreCloseWindow(now = new Date()): boolean {
  const { minutes, weekday } = istParts(now);
  return weekday >= 1 && weekday <= 5 && minutes >= 15 * 60 && minutes < 15 * 60 + 30;
}
