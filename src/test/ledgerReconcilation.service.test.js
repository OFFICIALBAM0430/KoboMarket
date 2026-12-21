jest.mock('../config/postgres', () => jest.fn());
const db = require('../config/postgres');
const { reconcileAllAccounts, reconcileAccount } = require('../services/ledgerReconcilation.service');

describe('ledgerReconcilation.service', () => {
  beforeEach(() => jest.clearAllMocks());
  test('rejects malformed account IDs', async () => {
    await expect(reconcileAccount('0')).rejects.toThrow('Invalid account ID');
    await expect(reconcileAccount('abc')).rejects.toThrow('Invalid account ID');
    expect(db).not.toHaveBeenCalled();
  });
  test('calculates account and ledger differences using integer kobo', async () => {
    const query = {
      leftJoin: jest.fn().mockReturnThis(), select: jest.fn().mockReturnThis(),
      groupBy: jest.fn().mockReturnThis(), orderBy: jest.fn().mockResolvedValue([
        { account_id: 7, owner_type: 'user', owner_id: 'u1', currency: 'NGN', account_balance_kobo: '1000', ledger_balance_kobo: '900', status: 'active' },
        { account_id: 8, owner_type: 'system', owner_id: null, currency: 'NGN', account_balance_kobo: '500', ledger_balance_kobo: '500', status: 'active' }
      ])
    };
    db.mockReturnValue(query);
    db.raw = jest.fn().mockReturnValue('raw');
    const result = await reconcileAllAccounts();
    expect(result.summary).toEqual({ totalAccounts: 2, reconciledAccounts: 1, accountsWithDiscrepancies: 1 });
    expect(result.accounts[0].differenceKobo).toBe('100');
    expect(result.accounts[0].reconciled).toBe(false);
    expect(result.success).toBe(false);
  });
});