jest.mock('../services/payoutRecord.service', () => ({ getPayoutByReference: jest.fn(), updatePayoutStatus: jest.fn() }));
jest.mock('../services/payoutReversal.service', () => ({ reverseFailedPayout: jest.fn() }));
jest.mock('../services/payoutWebhookEvent.service', () => ({ registerWebhookEvent: jest.fn(), markWebhookProcessed: jest.fn(), markWebhookFailed: jest.fn() }));
jest.mock('../services/payoutSettlement.service', () => ({ settleSuccessfulPayout: jest.fn(), restoreReversedPayoutToClearing: jest.fn() }));
const { registerWebhookEvent } = require('../services/payoutWebhookEvent.service');
const { handlePaystackPayoutWebhook } = require('../services/paystackPayoutWebhook.service');

describe('paystackPayoutWebhook.service', () => {
  beforeEach(() => jest.clearAllMocks());
  test('rejects unsupported or malformed events', async () => {
    await expect(handlePaystackPayoutWebhook({ event: 'charge.success', data: {} })).rejects.toThrow('Invalid or unsupported payout webhook');
    expect(registerWebhookEvent).not.toHaveBeenCalled();
  });
  test('does not process an event already marked as processed', async () => {
    registerWebhookEvent.mockResolvedValue({ alreadyProcessed: true });
    const result = await handlePaystackPayoutWebhook({ event: 'transfer.success', data: { reference: 'REF-1', amount: 5000, currency: 'NGN' } });
    expect(result.message).toBe('Webhook event already processed');
  });
  test('does not duplicate an event that is currently processing', async () => {
    registerWebhookEvent.mockResolvedValue({ currentlyProcessing: true });
    const result = await handlePaystackPayoutWebhook({ event: 'transfer.success', data: { reference: 'REF-1', amount: 5000, currency: 'NGN' } });
    expect(result.message).toBe('Webhook event is already being processed');
  });
});