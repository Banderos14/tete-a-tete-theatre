import { describe, expect, it, vi } from 'vitest';
import { safeStop } from '../../src/pages/TicketCheckPage/useQrScanner';
import { paidAmountSuffix } from '../../src/pages/TicketCheckPage/paidAmountSuffix';

describe('safeStop: «Отмена»/«Назад» не роняют страницу', () => {
  it('не бросает, если clear() ругается на идущий скан', async () => {
    const scanner = {
      stop: vi.fn().mockResolvedValue(undefined),
      clear: vi.fn(() => { throw 'Cannot clear while scan is ongoing, close it first.'; }),
    };
    await expect(safeStop(scanner)).resolves.toBeUndefined();
  });
  it('не бросает, если stop() кидает синхронно (сканер не запущен)', async () => {
    const scanner = {
      stop: vi.fn(() => { throw 'Cannot stop, scanner is not running or paused.'; }),
      clear: vi.fn(),
    };
    await expect(safeStop(scanner)).resolves.toBeUndefined();
    expect(scanner.clear).toHaveBeenCalled();
  });
  it('clear() вызывается только после завершения stop()', async () => {
    const order: string[] = [];
    const scanner = {
      stop: vi.fn(async () => { await Promise.resolve(); order.push('stop'); }),
      clear: vi.fn(() => { order.push('clear'); }),
    };
    await safeStop(scanner);
    expect(order).toEqual(['stop', 'clear']);
  });
});

describe('paidAmountSuffix', () => {
  it('показывает сумму в скобках', () => expect(paidAmountSuffix(24)).toBe(' (24 €)'));
  it('молчит при нулевой сумме', () => expect(paidAmountSuffix(0)).toBe(''));
});
