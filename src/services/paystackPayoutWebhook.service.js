const db = require('../config/postgres');
const { getPayoutByReference, updatePayoutStatus } = require('./payoutRecord.service');
const { reverseFailedPayout } = require('./payoutReversal.service');
const { registerWebhookEvent, markWebhookProcessed, markWebhookFailed } = require('./payoutWebhookEvent.service');
const { settleSuccessfulPayout, restoreReversedPayoutToClearing } = require('./payoutSettlement.service');

const handlePaystackPayoutWebhook = async (event) => {
    const { event: eventType, data } = event || {};
    const supported = ['transfer.success', 'transfer.failed', 'transfer.reversed'];
    if (!data || typeof data.reference !== 'string' || !supported.includes(eventType)) {
        throw new Error('Invalid or unsupported payout webhook');
    }

    const eventKey = `${eventType}:${data.reference}`;
    const registration = await registerWebhookEvent({
        eventKey, eventType, payoutReference: data.reference, payload: event
    });
    if (registration.alreadyProcessed) return { success: true, message: 'Webhook event already processed' };
    if (registration.currentlyProcessing) return { success: true, message: 'Webhook event is already being processed' };

    try {
        const result = await db.transaction(async (trx) => {
            // All payout event types serialize on this row, not merely on their event key.
            const payout = await getPayoutByReference(data.reference, trx, true);
            if (String(data.amount) !== String(payout.amount_kobo) || data.currency !== 'NGN') {
                throw new Error('Webhook details do not match payout');
            }

            if (eventType === 'transfer.success') {
                if (payout.status === 'paid') {
                    await markWebhookProcessed(eventKey, trx);
                    return { message: 'Payout already completed' };
                }
                if (payout.status !== 'processing') throw new Error('Conflicting payout status');

                await settleSuccessfulPayout({
                    trx, amountKobo: Number(payout.amount_kobo),
                    reference: payout.reference, idempotencyKey: payout.reference
                });
                await updatePayoutStatus({
                    trx, payoutId: payout.id, status: 'paid',
                    providerReference: data.transfer_code || null
                });
            } else {
                if (eventType === 'transfer.failed' && payout.status === 'failed') {
                    throw new Error('Payout is already failed and awaiting reversal reconciliation');
                }
                if (eventType === 'transfer.failed' && payout.status !== 'processing') {
                    throw new Error('A failed transfer must reference a processing payout');
                }
                if (eventType === 'transfer.reversed' && payout.status !== 'paid') {
                    throw new Error('A reversed transfer must reference a paid payout');
                }

                if (eventType === 'transfer.reversed') {
                    await restoreReversedPayoutToClearing({
                        trx, amountKobo: Number(payout.amount_kobo),
                        reference: payout.reference, idempotencyKey: payout.reference
                    });
                }

                await updatePayoutStatus({
                    trx, payoutId: payout.id, status: 'failed',
                    failureReason: data.reason || eventType
                });
                const reversal = await reverseFailedPayout({
                    trx, vendorId: payout.user_id,
                    amountKobo: Number(payout.amount_kobo),
                    idempotencyKey: `payout-reversal:${payout.reference}`,
                    reference: `REV-${payout.reference}`,
                    originalPayoutReference: payout.reference,
                    reason: eventType === 'transfer.reversed' ? 'PAYOUT_REVERSED' : 'PAYOUT_FAILED'
                });
                await updatePayoutStatus({
                    trx, payoutId: payout.id, status: 'reversed',
                    reversalTransactionId: String(reversal.transaction.transaction.id)
                });
            }

            await markWebhookProcessed(eventKey, trx);
            return { message: 'Payout webhook processed successfully' };
        });
        return { success: true, message: result.message };
    } catch (error) {
        // Marking failed is deliberately outside the rolled-back financial transaction.
        await markWebhookFailed(eventKey, error.message).catch((markError) => {
            console.error('Unable to mark payout webhook failed:', markError.message);
        });
        throw error;
    }
};

module.exports = { handlePaystackPayoutWebhook };
