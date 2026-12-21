jest.mock('axios', () => ({
    create: jest.fn()
}));

const axios = require('axios');
const client = {
    get: jest.fn(),
    post: jest.fn()
};

describe('Paystack transfer verification client', () => {
    let verifyTransfer;

    beforeEach(() => {
        jest.clearAllMocks();
        process.env.PAYSTACK_SECRET_KEY = 'test-paystack-secret';
        axios.create.mockReturnValue(client);
        jest.resetModules();
        verifyTransfer = require('../services/paystackTransfer.service').verifyTransfer;
    });

    test('verifies a transfer using its encoded reference', async () => {
        const transfer = {
            reference: 'PAY-123',
            amount: 150000,
            currency: 'NGN',
            status: 'success'
        };
        client.get.mockResolvedValue({
            data: { status: true, data: transfer }
        });

        await expect(verifyTransfer('PAY-123')).resolves.toEqual(transfer);
        expect(client.get).toHaveBeenCalledWith('/transfer/verify/PAY-123');
    });

    test('rejects empty or invalid transfer references before making a request', async () => {
        await expect(verifyTransfer(' ')).rejects.toThrow('valid transfer reference');
        expect(client.get).not.toHaveBeenCalled();
    });

    test('rejects unsuccessful Paystack verification responses', async () => {
        client.get.mockResolvedValue({
            data: { status: false, message: 'Transfer not found' }
        });
        await expect(verifyTransfer('PAY-404')).rejects.toThrow('Transfer not found');
    });
});
