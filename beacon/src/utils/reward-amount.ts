import { STAR_CURRENCY, formatChoreValue } from '../types/family';

export function formatRewardAmount(amount: number, currencySymbol: string): string {
  const cents = Math.round(amount * 100);
  if (currencySymbol === STAR_CURRENCY) return `${cents / 100} ${STAR_CURRENCY}`;
  return formatChoreValue(cents, currencySymbol) || `${currencySymbol}0.00`;
}
