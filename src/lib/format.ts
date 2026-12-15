import type { Range } from './atlas';

const dayMonth = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const dayMonthYear = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const monthName = new Intl.DateTimeFormat('en-GB', { month: 'short', timeZone: 'UTC' });

export const count = new Intl.NumberFormat('en-GB');

export const year = (t: number) => new Date(t).getUTCFullYear();

function isWholeYear(r: Range) {
  const y = year(r.start);
  return r.start === Date.UTC(y, 0, 1) && r.end === Date.UTC(y + 1, 0, 1) - 1;
}

/** "2024", "3 Mar to 14 Aug 2024", or "3 Mar 2023 to 14 Aug 2024". */
export function formatRange(r: Range): string {
  if (isWholeYear(r)) return String(year(r.start));
  if (year(r.start) === year(r.end)) {
    const a = dayMonth.format(r.start);
    const b = dayMonthYear.format(r.end);
    return a === dayMonth.format(r.end) ? b : `${a} to ${b}`;
  }
  return `${dayMonthYear.format(r.start)} to ${dayMonthYear.format(r.end)}`;
}

export const formatDay = (t: number) => dayMonthYear.format(t);
export const formatMonth = (t: number) => monthName.format(t);

export function formatDistance(metres: number): string {
  if (metres < 1000) return `${Math.round(metres)} m`;
  return `${count.format(Math.round(metres / 1000))} km`;
}

/** "38.72° N, 9.14° W" */
/** Two decimals is about a kilometre; four is about ten metres. */
export function formatCoords(lat: number, lon: number, digits = 2): string {
  return `${Math.abs(lat).toFixed(digits)}° ${lat >= 0 ? 'N' : 'S'}, ${Math.abs(lon).toFixed(digits)}° ${lon >= 0 ? 'E' : 'W'}`;
}

const WORDS = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];
export const numberWord = (n: number) => WORDS[n] ?? count.format(n);

export const plural = (n: number, one: string, many = `${one}s`) => `${count.format(n)} ${n === 1 ? one : many}`;
