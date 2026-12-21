jest.mock('../config/postgres', () => jest.fn());
const db = require('../config/postgres');
const { createPayoutRecord, getPayoutByReference, saveRecipientCode, updatePayoutStatus, claimPayoutForProcessing } = require('../services/payoutRecord.service');

describe('payoutRecord.service', () => {
  beforeEach(() => jest.clearAllMocks());
  test('rejects incomplete payout details', async () => {
    await expect(createPayoutRecord({ userId: 'u1' })).rejects.toThrow('All payout details are required');
  });
  test('rejects non-positive or non-integer payout amounts', async () => {
    await expect(createPayoutRecord({ userId: 'u1', transactionId: 't1', amountKobo: '0', reference: 'r1', idempotencyKey: 'k1' })).rejects.toThrow('Invalid payout amount');
  });
  test('requires payout ID and recipient code', async () => {
    await expect(saveRecipientCode(null, 'RCP_1')).rejects.toThrow('Payout ID and recipient code are required');
  });
  test('returns null when no pending payout can be claimed', async () => {
    const query = { where: jest.fn().mockReturnThis(), update: jest.fn().mockReturnThis(), returning: jest.fn().mockResolvedValue([]) };
    db.mockReturnValue(query); db.fn = { now: jest.fn(() => 'now') };
    await expect(claimPayoutForProcessing('p1')).resolves.toBeNull();
    expect(query.where).toHaveBeenCalledWith({ id: 'p1', status: 'pending' });
  });
  test('looks up payout records by provider reference', async () => {
    const query = { where: jest.fn().mockReturnThis(), first: jest.fn().mockResolvedValue({ id: 'p1' }) };
    db.mockReturnValue(query);
    await expect(getPayoutByReference('REF-1')).resolves.toEqual({ id: 'p1' });
  });
});