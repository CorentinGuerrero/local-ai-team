const dateFormat = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris', dateStyle: 'short', timeStyle: 'short', hourCycle: 'h23' });
export function scheduleSlot({ day, time }: { day: string | number; time: string }, clock = new Date()) {
  const parts = Object.fromEntries(dateFormat.formatToParts(clock).map(part => [part.type, part.value]));
  if (day === 'hourly') return parts.year + '-' + parts.month + '-' + parts.day + 'T' + parts.hour + ':00';
  const calendar = new Date(Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day)));
  const elapsed = day === 'daily' ? 0 : (calendar.getUTCDay() - Number(day) + 7) % 7;
  const wait = elapsed === 0 && parts.hour + ':' + parts.minute < time;
  calendar.setUTCDate(calendar.getUTCDate() - elapsed - (wait ? (day === 'daily' ? 1 : 7) : 0));
  return calendar.toISOString().slice(0, 10) + 'T' + time;
}
export function localStamp(date: string | Date | number) {
  const parts = Object.fromEntries(dateFormat.formatToParts(new Date(date)).map(part => [part.type, part.value]));
  return parts.year + '-' + parts.month + '-' + parts.day + 'T' + parts.hour + ':' + parts.minute;
}
