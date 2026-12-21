jest.mock('../config/postgres', () => jest.fn());
jest.mock('../services/paystackTransfer.service', () => ({
    verifyTransfer: jest.fn()
}));
jest.mock('../services/paystackPayoutWebhook.service', () => ({
    handlePaystackPayoutWebhook: jest.fn()
}));

const db = require('../config/postgres');
const { verifyTransfer } = require('../services/paystackTransfer.service');
const { handlePaystackPayoutWebhook } = require('../services/paystackPayoutWebhook.service');
const { reconcileStalePayouts } = require('../services/payoutReconciliation.service');

const makeQuery = rows => ({
    select: jest.fn().mockReturnThis(),
    where: jest.fn().mockReturnThis(),
    andWhere: jest.fn().mockReturnThis(),
    orderBy: jest.fn().mockReturnThis(),
    limit: jest.fn().mockResolvedValue(rows)
});

describe('payout reconciliation service', () => {
    beforeEach(() => jest.clearAllMocks());

    test('reconciles a stale successful transfer through the idempotent webhook handler', async () => {
        const payout = {
            reference: 'PAY-123',
            amount_kobo: '150000',
            status: 'processing',
            updated_at: new Date('2026-12-20T00:00:00.000Z')
        };
        db.mockReturnValue(makeQuery([payout]));
        verifyTransfer.mockResolvedValue({
            reference: 'PAY-123',
            amount: 150000,
            currency: 'NGN',
            status: 'success',
            transfer_code: 'TRF-123'
        });
        handlePaystackPayoutWebhook.mockResolvedValue({ success: true });

        const result = await reconcileStalePayouts({
            now: new Date('2026-12-21T00:00:00.000Z')
        });

        expect(result).toEqual([{
            reference: 'PAY-123',
            status: 'reconciled',
            providerStatus: 'success'
        }]);
        expect(handlePaystackPayoutWebhook).toHaveBeenCalledWith({
            event: 'transfer.success',
            data: {
                reference: 'PAY-123',
                amount: 150000,
                currency: 'NGN',
                transfer_code: 'TRF-123',
                reason: 'success'
            }
        });
    });

    test('leaves non-terminal Paystack transfer states pending', async () => {
        db.mockReturnValue(makeQuery([{
            reference: 'PAY-124',
            amount_kobo: '150000'
        }]));
        verifyTransfer.mockResolvedValue({
            reference: 'PAY-124',
            amount: 150000,
            currency: 'NGN',
            status: 'pending'
        });

        const result = await reconcileStalePayouts();
        expect(result[0].status).toBe('pending');
        expect(handlePaystackPayoutWebhook).not.toHaveBeenCalled();
    });

    test('does not process a provider response with mismatched amount or currency', async () => {
        db.mockReturnValue(makeQuery([{
            reference: 'PAY-125',
            amount_kobo: '150000'
        }]));
        verifyTransfer.mockResolvedValue({
            reference: 'PAY-125',
            amount: 149999,
            currency: 'NGN',
            status: 'success'
        });

        const result = await reconcileStalePayouts();
        expect(result[0].status).toBe('skipped');
        expect(handlePaystackPayoutWebhook).not.toHaveBeenCalled();
    });

    test('continues processing later payouts when one provider lookup fails', async () => {
        db.mockReturnValue(makeQuery([
            { reference: 'PAY-126', amount_kobo: '150000' },
            { reference: 'PAY-127', amount_kobo: '150000' }
        ]));
        verifyTransfer
            .mockRejectedValueOnce(new Error('Paystack timeout'))
            .mockResolvedValueOnce({
                reference: 'PAY-127',
                amount: 150000,
                currency: 'NGN',
                status: 'pending'
            });

        const result = await reconcileStalePayouts();
        expect(result.map(item => item.status)).toEqual(['error', 'pending']);
        expect(verifyTransfer).toHaveBeenCalledTimes(2);
    });

    test('rejects unsafe reconciliation thresholds and batch sizes', async () => {
        await expect(reconcileStalePayouts({ olderThanMinutes: 1 }))
            .rejects.toThrow('between 5 and 1440 minutes');
        await expect(reconcileStalePayouts({ limit: 1000 }))
            .rejects.toThrow('between 1 and 50');
        expect(db).not.toHaveBeenCalled();
    });
});
