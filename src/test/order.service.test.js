jest.mock('../config/postgres', () => ({ transaction: jest.fn() }));
jest.mock('../models/cart.model', () => ({ findOne: jest.fn() }));
jest.mock('../models/product.model', () => ({ findOne: jest.fn(), updateOne: jest.fn() }));
jest.mock('../models/vendorStore.model', () => ({}));
jest.mock('../models/stockAdjustment.model', () => ({ findOne: jest.fn(), create: jest.fn() }));
jest.mock('../queues/orderCompletion.queue', () => ({ orderCompletionQueue: { add: jest.fn() } }));
jest.mock('../services/userAccount.service', () => ({ getUserAccount: jest.fn() }));
jest.mock('../services/systemAccount.service', () => ({ getSystemAccount: jest.fn() }));
jest.mock('../services/ledger.service', () => ({ postLedgerTransaction: jest.fn() }));
const { checkout, cancelSubOrder } = require('../services/order.service');

describe('order.service', () => {
  test('requires buyer authentication for checkout', async () => {
    await expect(checkout({ idempotencyKey: 'key-123456789', shippingAddress: {} })).rejects.toMatchObject({ message: 'Buyer authentication is required', statusCode: 401 });
  });
  test('requires checkout details', async () => {
    await expect(checkout({ buyerId: 'buyer-1' })).rejects.toThrow('Valid checkout details and idempotency key are required');
  });
  test('requires buyer authentication for cancellation', async () => {
    await expect(cancelSubOrder({ subOrderId: '1' })).rejects.toMatchObject({ message: 'Authentication required', statusCode: 401 });
  });
  test('requires a suborder ID for cancellation', async () => {
    await expect(cancelSubOrder({ buyerId: 'buyer-1' })).rejects.toThrow('Suborder ID is required');
  });
});