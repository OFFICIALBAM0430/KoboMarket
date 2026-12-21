jest.mock('../config/postgres', () => {
  const db = jest.fn();
  db.transaction = jest.fn();
  db.fn = { now: jest.fn(() => 'now') };
  return db;
});
jest.mock('../services/userAccount.service', () => ({ getUserAccount: jest.fn() }));
jest.mock('../services/systemAccount.service', () => ({ getSystemAccount: jest.fn() }));
jest.mock('../services/ledger.service', () => ({ postLedgerTransaction: jest.fn() }));
const { openDispute, resolveDispute, listOpenDisputes } = require('../services/dispute.service');

describe('dispute.service', () => {
  test('requires buyer authentication to open a dispute', async () => {
    await expect(openDispute({ subOrderId: 1, reason: 'item', description: 'issue' })).rejects.toMatchObject({ statusCode: 401 });
  });
  test('requires administrator authentication to resolve a dispute', async () => {
    await expect(resolveDispute({ disputeId: 1, resolution: 'full_refund' })).rejects.toMatchObject({ statusCode: 401 });
  });
  test('rejects unsupported dispute resolutions', async () => {
    await expect(resolveDispute({ disputeId: 1, adminId: 'admin-1', resolution: 'unknown' })).rejects.toThrow('Invalid dispute resolution');
  });
  test('lists open disputes in a bounded query', async () => {
    const query = { leftJoin: jest.fn().mockReturnThis(), select: jest.fn().mockReturnThis(), where: jest.fn().mockReturnThis(), orderBy: jest.fn().mockReturnThis(), limit: jest.fn().mockResolvedValue([]) };
    const db = require('../config/postgres');
    db.mockReturnValue(query);
    await expect(listOpenDisputes()).resolves.toEqual([]);
    expect(query.limit).toHaveBeenCalledWith(100);
  });
});