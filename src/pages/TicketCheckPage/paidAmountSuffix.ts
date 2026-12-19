// Сумма брони в скобках для строк «Оплачено»; пусто, если суммы нет.
export function paidAmountSuffix(totalAmount: number): string {
  return totalAmount > 0 ? ` (${totalAmount} €)` : '';
}
