const { getSystemAccount } = require('./systemAccount.service');
const { postLedgerTransaction } = require('./ledger.service');

const validate = (amountKobo, reference, idempotencyKey, amountMessage = 'Invalid payout settlement amount', referenceMessage = 'Settlement reference and idempotency key are required') => {
    if (!Number.isSafeInteger(amountKobo) || amountKobo <= 0) {
        throw new Error(amountMessage);
    }
    if (typeof reference !== 'string' || !reference.trim() ||
        typeof idempotencyKey !== 'string' || !idempotencyKey.trim()) {
        throw new Error(referenceMessage);
    }
};

const settleSuccessfulPayout = async ({ amountKobo, reference, idempotencyKey, trx = null }) => {
    validate(amountKobo, reference, idempotencyKey);
    const clearingAccount = await getSystemAccount('PLATFORM_PAYOUT_CLEARING');
    const settledAccount = await getSystemAccount('PLATFORM_PAYOUT_SETTLED');
    return postLedgerTransaction({
        trx,
        reference: `SETTLE-${reference}`,
        idempotencyKey: `payout-settlement:${idempotencyKey}`,
        type: 'PAYOUT_SETTLEMENT',
        metadata: { payoutReference: reference, amountKobo },
        entries: [
            { accountId: clearingAccount.id, direction: 'debit', amountKobo },
            { accountId: settledAccount.id, direction: 'credit', amountKobo }
        ]
    });
};

const restoreReversedPayoutToClearing = async ({ amountKobo, reference, idempotencyKey, trx = null }) => {
    validate(amountKobo, reference, idempotencyKey, 'Invalid reversed payout amount', 'Reversal reference and idempotency key are required');
    const settledAccount = await getSystemAccount('PLATFORM_PAYOUT_SETTLED');
    const clearingAccount = await getSystemAccount('PLATFORM_PAYOUT_CLEARING');
    return postLedgerTransaction({
        trx,
        reference: `RESTORE-${reference}`,
        idempotencyKey: `payout-restore:${idempotencyKey}`,
        type: 'PAYOUT_RESTORE',
        metadata: { payoutReference: reference, amountKobo },
        entries: [
            { accountId: settledAccount.id, direction: 'debit', amountKobo },
            { accountId: clearingAccount.id, direction: 'credit', amountKobo }
        ]
    });
};

module.exports = { settleSuccessfulPayout, restoreReversedPayoutToClearing };
