const db = require('../config/postgres');

const ALLOWED_TRANSITIONS = {
    pending: ['processing', 'failed'],
    processing: ['paid', 'failed'],
    paid: ['reversed'],
    failed: ['reversed'],
    reversed: []
};

const createError = (message, statusCode = 400) => {
    const error = new Error(message);
    error.statusCode = statusCode;
    return error;
};

const findExistingPayout = async (idempotencyKey, query = db) => {
    const payout = await query('payout_requests as p')
        .leftJoin('transactions as t', 't.id', 'p.transaction_id')
        .select('p.*', 't.metadata as transaction_metadata')
        .where('p.idempotency_key', idempotencyKey)
        .first();
    return payout || null;
};

const createPayoutRecord = async ({
    userId,
    transactionId,
    amountKobo,
    reference,
    idempotencyKey,
    trx = null
}) => {
    if (!userId || !transactionId || !reference || !idempotencyKey) {
        throw createError('All payout details are required');
    }

    if (!/^[1-9]\d*$/.test(String(amountKobo))) {
        throw createError('Invalid payout amount');
    }

    const query = trx || db;
    const [payout] = await query('payout_requests')
        .insert({
            user_id: String(userId),
            transaction_id: String(transactionId),
            amount_kobo: String(amountKobo),
            reference,
            idempotency_key: idempotencyKey
        })
        .onConflict('idempotency_key')
        .ignore()
        .returning('*');

    if (payout) {
        return payout;
    }

    const existing = await findExistingPayout(idempotencyKey, query);

    if (!existing) {
        throw createError(
            'Payout record could not be created or retrieved',
            500
        );
    }

    if (
        existing.user_id !== String(userId) ||
        String(existing.transaction_id) !== String(transactionId) ||
        String(existing.amount_kobo) !== String(amountKobo) ||
        existing.reference !== reference
    ) {
        throw createError(
            'Idempotency key was reused with different payout details',
            409
        );
    }

    return existing;
};

const getPayoutByReference = async (reference, query = db, lock = false) => {
    let builder = query('payout_requests')
        .where({ reference });
    if (lock && typeof builder.forUpdate === 'function') builder = builder.forUpdate();
    const payout = await builder.first();

    if (!payout) {
        throw createError('Payout request not found', 404);
    }

    return payout;
};

const saveRecipientCode = async (payoutId, recipientCode) => {
    if (!payoutId || !recipientCode) {
        throw createError('Payout ID and recipient code are required');
    }

    const [updated] = await db('payout_requests')
        .where({ id: payoutId })
        .update({
            recipient_code: recipientCode,
            updated_at: db.fn.now()
        })
        .returning('*');

    if (!updated) {
        throw createError('Payout request not found', 404);
    }

    return updated;
};

const updatePayoutStatus = async ({
    payoutId,
    status,
    failureReason = null,
    providerReference = null,
    reversalTransactionId = null,
    trx: existingTrx = null
}) => {
    const execute = async (trx) => {
        const payout = await trx('payout_requests')
            .where({ id: payoutId })
            .forUpdate()
            .first();

        if (!payout) {
            throw createError('Payout request not found', 404);
        }

        const allowed = ALLOWED_TRANSITIONS[payout.status] || [];

        if (payout.status !== status && !allowed.includes(status)) {
            throw createError(
                `Cannot change payout from ${payout.status} to ${status}`,
                409
            );
        }

        const updates = {
            status,
            updated_at: trx.fn.now()
        };

        if (status === 'failed') {
            updates.failure_reason = failureReason;
        }

        if (providerReference) {
            updates.provider_reference = providerReference;
        }

        if (status === 'reversed') {
            if (!reversalTransactionId) {
                throw createError(
                    'Reversal transaction ID is required'
                );
            }

            updates.reversal_transaction_id =
                String(reversalTransactionId);
        }

        const [updated] = await trx('payout_requests')
            .where({ id: payoutId })
            .update(updates)
            .returning('*');

        return updated;
    };
    return existingTrx ? execute(existingTrx) : db.transaction(execute);
};

const claimPayoutForProcessing = async (payoutId) => {
    const [claimed] = await db('payout_requests')
        .where({
            id: payoutId,
            status: 'pending'
        })
        .update({
            status: 'processing',
            updated_at: db.fn.now()
        })
        .returning('*');

    return claimed || null;
};

module.exports = {
    createPayoutRecord,
    getPayoutByReference,
    updatePayoutStatus,
    saveRecipientCode,
    getPayoutByIdempotencyKey: findExistingPayout,
    claimPayoutForProcessing
};
