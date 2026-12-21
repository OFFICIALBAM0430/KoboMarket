const db = require('../config/postgres');
const { verifyTransfer } = require('./paystackTransfer.service');
const { handlePaystackPayoutWebhook } = require('./paystackPayoutWebhook.service');

const TERMINAL_EVENT_TYPES = {
    success: 'transfer.success',
    failed: 'transfer.failed',
    reversed: 'transfer.reversed'
};

const reconcileStalePayouts = async ({
    olderThanMinutes = 15,
    limit = 10,
    now = new Date()
} = {}) => {
    if (!Number.isSafeInteger(olderThanMinutes) || olderThanMinutes < 5 || olderThanMinutes > 1440) {
        throw new Error('Payout reconciliation age must be between 5 and 1440 minutes');
    }
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 50) {
        throw new Error('Payout reconciliation batch size must be between 1 and 50');
    }
    if (!(now instanceof Date) || Number.isNaN(now.getTime())) {
        throw new Error('A valid reconciliation timestamp is required');
    }

    const cutoff = new Date(now.getTime() - olderThanMinutes * 60 * 1000);
    const stalePayouts = await db('payout_requests')
        .select('reference', 'amount_kobo', 'status', 'updated_at')
        .where({ status: 'processing' })
        .andWhere('updated_at', '<=', cutoff)
        .orderBy('updated_at', 'asc')
        .limit(limit);

    const results = [];
    for (const payout of stalePayouts) {
        try {
            const transfer = await verifyTransfer(payout.reference);

            if (
                !transfer ||
                transfer.reference !== payout.reference ||
                String(transfer.amount) !== String(payout.amount_kobo) ||
                transfer.currency !== 'NGN'
            ) {
                results.push({
                    reference: payout.reference,
                    status: 'skipped',
                    reason: 'Paystack verification details do not match the payout record'
                });
                continue;
            }

            const eventType = TERMINAL_EVENT_TYPES[transfer.status];
            if (!eventType) {
                results.push({
                    reference: payout.reference,
                    status: 'pending',
                    providerStatus: transfer.status || 'unknown'
                });
                continue;
            }

            await handlePaystackPayoutWebhook({
                event: eventType,
                data: {
                    reference: transfer.reference,
                    amount: transfer.amount,
                    currency: transfer.currency,
                    transfer_code: transfer.transfer_code || null,
                    reason: typeof transfer.failures === 'string'
                        ? transfer.failures
                        : transfer.reason || transfer.status
                }
            });

            results.push({
                reference: payout.reference,
                status: 'reconciled',
                providerStatus: transfer.status
            });
        } catch (error) {
            console.error(
                `Payout reconciliation failed for ${payout.reference}:`,
                error.message
            );
            results.push({
                reference: payout.reference,
                status: 'error',
                message: error.message
            });
        }
    }

    return results;
};

module.exports = { reconcileStalePayouts };
