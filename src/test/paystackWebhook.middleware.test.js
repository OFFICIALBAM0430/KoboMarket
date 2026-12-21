const crypto = require('crypto');
const { verifyPaystackWebhook } = require('../middleware/paystackWebhook.middleware');

const makeResponse = () => ({
    status: jest.fn().mockReturnThis(),
    json: jest.fn().mockReturnThis()
});

describe('Paystack webhook signature middleware', () => {
    const secret = 'test-paystack-secret';

    beforeEach(() => {
        process.env.PAYSTACK_SECRET_KEY = secret;
    });

    test('verifies the raw body and parses a valid signed event', () => {
        const rawBody = Buffer.from(JSON.stringify({ event: 'transfer.success', data: { reference: 'PAYOUT-1' } }));
        const signature = crypto.createHmac('sha512', secret).update(rawBody).digest('hex');
        const req = { headers: { 'x-paystack-signature': signature }, body: rawBody };
        const res = makeResponse();
        const next = jest.fn();

        verifyPaystackWebhook(req, res, next);

        expect(req.body).toEqual({ event: 'transfer.success', data: { reference: 'PAYOUT-1' } });
        expect(next).toHaveBeenCalledTimes(1);
        expect(res.status).not.toHaveBeenCalled();
    });

    test('rejects a signature that does not match the raw body', () => {
        const req = {
            headers: { 'x-paystack-signature': 'a'.repeat(128) },
            body: Buffer.from('{"event":"transfer.success"}')
        };
        const res = makeResponse();
        const next = jest.fn();

        verifyPaystackWebhook(req, res, next);

        expect(res.status).toHaveBeenCalledWith(401);
        expect(next).not.toHaveBeenCalled();
    });

    test('rejects malformed JSON even when its raw-body signature is valid', () => {
        const rawBody = Buffer.from('{invalid-json');
        const signature = crypto.createHmac('sha512', secret).update(rawBody).digest('hex');
        const req = { headers: { 'x-paystack-signature': signature }, body: rawBody };
        const res = makeResponse();
        const next = jest.fn();

        verifyPaystackWebhook(req, res, next);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(next).not.toHaveBeenCalled();
    });

    test('fails closed when the Paystack secret is not configured', () => {
        delete process.env.PAYSTACK_SECRET_KEY;
        const rawBody = Buffer.from('{}');
        const req = { headers: { 'x-paystack-signature': 'a'.repeat(128) }, body: rawBody };
        const res = makeResponse();
        const next = jest.fn();

        verifyPaystackWebhook(req, res, next);

        expect(res.status).toHaveBeenCalledWith(500);
        expect(next).not.toHaveBeenCalled();
    });
});
