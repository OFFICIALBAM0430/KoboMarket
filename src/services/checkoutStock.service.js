const mongoose = require('mongoose');
const Product = require('../models/product.model');
const CheckoutStockReservation = require('../models/checkoutStockReservation.model');

const validateCheckoutKey = (checkoutKey) =>
    typeof checkoutKey === 'string' &&
    checkoutKey.trim().length >= 10 &&
    checkoutKey.trim().length <= 150;

const reserveCheckoutStock = async ({ checkoutKey, items }) => {
    if (!validateCheckoutKey(checkoutKey) || !Array.isArray(items) || items.length === 0 || items.length > 100) {
        throw new Error('Checkout stock reservation details are required');
    }

    const quantities = new Map();
    for (const item of items) {
        if (!item || typeof item !== 'object') {
            throw new Error('Invalid checkout stock reservation item');
        }
        const productId = String(item.productId || '');
        const quantity = Number(item.quantity);
        if (!mongoose.isValidObjectId(productId) ||
            !Number.isSafeInteger(quantity) || quantity <= 0 || quantity > 10000) {
            throw new Error('Invalid checkout stock reservation item');
        }
        const totalQuantity = (quantities.get(productId) || 0) + quantity;
        if (!Number.isSafeInteger(totalQuantity) || totalQuantity > 10000) {
            throw new Error('Checkout stock quantity exceeds supported range');
        }
        quantities.set(productId, totalQuantity);
    }

    const session = await mongoose.startSession();
    try {
        await session.withTransaction(async () => {
            for (const [productId, quantity] of quantities) {
                const existing = await CheckoutStockReservation.findOne({
                    checkoutKey,
                    product: productId
                }).session(session);

                if (existing) {
                    throw Object.assign(
                        new Error('A checkout using this idempotency key is already in progress or has been reserved'),
                        { statusCode: 409 }
                    );
                }

                const result = await Product.updateOne(
                    { _id: productId, status: 'active', stock: { $gte: quantity } },
                    { $inc: { stock: -quantity } },
                    { session }
                );
                if (result.modifiedCount !== 1) {
                    throw Object.assign(new Error('Stock changed during checkout. Please try again.'), { statusCode: 409 });
                }

                await CheckoutStockReservation.create([{
                    checkoutKey,
                    product: productId,
                    quantity,
                    status: 'reserved'
                }], { session });
            }
        });
    } finally {
        await session.endSession();
    }
    return { reservedCount: quantities.size };
};

const commitCheckoutStock = async ({ checkoutKey, orderReference }) => {
    if (
        !validateCheckoutKey(checkoutKey) ||
        typeof orderReference !== 'string' ||
        !orderReference.trim() ||
        orderReference.length > 150
    ) {
        throw new Error('Valid checkout key and order reference are required');
    }
    const result = await CheckoutStockReservation.updateMany(
        { checkoutKey, status: 'reserved' },
        { $set: { status: 'committed', orderReference } }
    );
    return result.modifiedCount;
};

const releaseCheckoutStock = async ({ checkoutKey }) => {
    if (!validateCheckoutKey(checkoutKey)) {
        throw new Error('A valid checkout key is required to release stock');
    }

    const session = await mongoose.startSession();
    let releasedCount = 0;
    try {
        await session.withTransaction(async () => {
            const reservations = await CheckoutStockReservation.find({
                checkoutKey,
                status: 'reserved'
            }).session(session);

            for (const reservation of reservations) {
                const claimed = await CheckoutStockReservation.updateOne(
                    { _id: reservation._id, status: 'reserved' },
                    { $set: { status: 'released' } },
                    { session }
                );
                if (claimed.modifiedCount !== 1) continue;

                const restored = await Product.updateOne(
                    { _id: reservation.product },
                    { $inc: { stock: reservation.quantity } },
                    { session }
                );
                if (restored.matchedCount !== 1) {
                    throw new Error(`Cannot restore stock for product ${reservation.product}`);
                }
                releasedCount += 1;
            }
        });
    } finally {
        await session.endSession();
    }
    return releasedCount;
};

const reconcileStaleCheckoutStock = async ({ db, olderThanMinutes = 30 } = {}) => {
    if (!db) throw new Error('PostgreSQL database connection is required');
    if (!Number.isSafeInteger(olderThanMinutes) || olderThanMinutes < 1 || olderThanMinutes > 1440) {
        throw new Error('Stale checkout threshold must be between 1 and 1440 minutes');
    }

    const cutoff = new Date(Date.now() - olderThanMinutes * 60 * 1000);
    const keys = await CheckoutStockReservation.distinct('checkoutKey', {
        status: 'reserved',
        createdAt: { $lte: cutoff }
    });

    const results = [];
    for (const checkoutKey of keys) {
        const order = await db('orders')
            .where({ idempotency_key: checkoutKey })
            .first('reference');

        if (order) {
            const committed = await CheckoutStockReservation.updateMany(
                { checkoutKey, status: 'reserved' },
                { $set: { status: 'committed', orderReference: order.reference } }
            );
            results.push({ checkoutKey, action: 'committed', count: committed.modifiedCount });
        } else {
            const released = await releaseCheckoutStock({ checkoutKey });
            results.push({ checkoutKey, action: 'released', count: released });
        }
    }
    return results;
};

module.exports = {
    reserveCheckoutStock,
    commitCheckoutStock,
    releaseCheckoutStock,
    reconcileStaleCheckoutStock
};
