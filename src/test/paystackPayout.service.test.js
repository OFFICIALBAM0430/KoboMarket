jest.mock('axios', () => ({ create: jest.fn(() => ({ post: jest.fn() })) }));
const axios = require('axios');
const paystackClient = axios.create();
const { createTransferRecipient, initiateBankTransfer } = require('../services/paystackPayout.service');

describe('paystackPayout.service', () => {
  beforeEach(() => jest.clearAllMocks());
  test('rejects invalid Nigerian bank details before making a request', async () => {
    await expect(createTransferRecipient({ accountName: 'Vendor', accountNumber: '123', bankCode: '058' })).rejects.toThrow('Valid Nigerian bank details are required');
    expect(paystackClient.post).not.toHaveBeenCalled();
  });
  test('rejects invalid transfer amounts', async () => {
    await expect(initiateBankTransfer({ amountKobo: 0, recipientCode: 'RCP_1', reference: 'REF_1' })).rejects.toThrow('Invalid transfer amount');
  });
  test('requires recipient code and reference', async () => {
    await expect(initiateBankTransfer({ amountKobo: 1000 })).rejects.toThrow('Recipient code and reference are required');
  });
});