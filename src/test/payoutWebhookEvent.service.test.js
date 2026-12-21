jest.mock('../config/postgres', () => {
  const db = jest.fn();
  db.transaction = jest.fn();
  db.fn = { now: jest.fn(() => 'now') };
  return db;
});
const db = require('../config/postgres');
const { registerWebhookEvent, markWebhookProcessed, markWebhookFailed } = require('../services/payoutWebhookEvent.service');

describe('payoutWebhookEvent.service', () => {
  beforeEach(() => jest.clearAllMocks());
  test('rejects invalid webhook event details before opening a transaction', async () => {
    await expect(registerWebhookEvent({ eventKey: '', eventType: 'transfer.success', payoutReference: 'REF-1', payload: {} })).rejects.toThrow('Invalid webhook event details');
    expect(db.transaction).not.toHaveBeenCalled();
  });
  test('rejects event keys longer than 150 characters', async () => {
    await expect(registerWebhookEvent({ eventKey: 'x'.repeat(151), eventType: 'transfer.success', payoutReference: 'REF-1', payload: {} })).rejects.toThrow('Webhook event key is too long');
  });
  test('requires a payload object', async () => {
    await expect(registerWebhookEvent({ eventKey: 'k1', eventType: 'transfer.success', payoutReference: 'REF-1', payload: [] })).rejects.toThrow('Invalid webhook event details');
  });
  test('throws when an event cannot be marked processed', async () => {
    const query = { where: jest.fn().mockReturnThis(), update: jest.fn().mockResolvedValue(0) };
    db.mockReturnValue(query);
    await expect(markWebhookProcessed('transfer.success:REF-1')).rejects.toMatchObject({ statusCode: 409 });
  });
  test('throws when an event cannot be marked failed', async () => {
    const query = { where: jest.fn().mockReturnThis(), update: jest.fn().mockResolvedValue(0) };
    db.mockReturnValue(query);
    await expect(markWebhookFailed('transfer.failed:REF-1', 'failed')).rejects.toMatchObject({ statusCode: 409 });
  });
});