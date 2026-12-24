/**
 * Upcoming demo installments: the 15th of a later month, always at least a month away, so
 * "add to next installment" keeps working however old the seed code is.
 */
export function demoInstallmentDates(now = new Date()) {
  const fifteenth = (monthsAhead: number) =>
    new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + monthsAhead, 15));
  return { next: fifteenth(2), following: fifteenth(5) };
}
