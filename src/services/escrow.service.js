const { getUserAccount } = require('./userAccount.service');
const { getSystemAccount } = require('./systemAccount.service');
const { postLedgerTransaction } = require('./ledger.service');

const MAX_BIGINT = 9223372036854775807n;

const transferToEscrow = async ({ userId, amountKobo, idempotencyKey, reference, metadata = {}, trx = null }) => {
    if (!userId) throw new Error('User ID is required');
    if (amountKobo === null || amountKobo === undefined || amountKobo === '') throw new Error('Transfer amount is required');
    if (
        (typeof amountKobo !== 'number' && typeof amountKobo !== 'string') ||
        (typeof amountKobo === 'number' && !Number.isSafeInteger(amountKobo)) ||
        !/^\d+$/.test(String(amountKobo))
    ) throw new Error('Transfer amount must be a positive integer in kobo');

    const amount = BigInt(amountKobo);
    if (amount <= 0n || amount > MAX_BIGINT) throw new Error('Transfer amount is outside the supported range');
    if (typeof idempotencyKey !== 'string' || !idempotencyKey.trim() || idempotencyKey.length > 150) {
        throw new Error('A valid idempotency key is required');
    }
    if (typeof reference !== 'string' || !reference.trim() || reference.length > 100) {
        throw new Error('A valid escrow reference is required');
    }
    if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) {
        throw new Error('Escrow metadata must be an object');
    }

    const ledgerAmount = typeof amountKobo === 'number' ? amountKobo : amount.toString();
    const buyerAccount = await getUserAccount(userId);
    const escrowAccount = await getSystemAccount('PLATFORM_ESCROW');
    const transaction = await postLedgerTransaction({
        trx,
        idempotencyKey: idempotencyKey.trim(),
        reference: reference.trim(),
        type: 'ESCROW_FUNDING',
        metadata: { ...metadata, userId: String(userId), escrowAccount: 'PLATFORM_ESCROW' },
        entries: [
            { accountId: buyerAccount.id, direction: 'debit', amountKobo: ledgerAmount },
            { accountId: escrowAccount.id, direction: 'credit', amountKobo: Number(amount) }
        ]
    });

    return { success: true, message: 'Funds transferred to escrow successfully', transaction };
};

module.exports = { transferToEscrow };
