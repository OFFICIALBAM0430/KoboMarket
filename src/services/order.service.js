
const crypto = require('crypto');
const mongoose = require('mongoose');
const StockAdjustment = require('../models/stockAdjustment.model');
const {
    reserveCheckoutStock,
    commitCheckoutStock,
    releaseCheckoutStock
} = require('./checkoutStock.service');

const db = require('../config/postgres');

const Cart = require('../models/cart.model');
const Product = require('../models/product.model');
const VendorStore = require('../models/vendorStore.model');
const { orderCompletionQueue } = require('../queues/orderCompletion.queue');
const { getUserAccount } = require('./userAccount.service');
const { getSystemAccount } = require('./systemAccount.service');
const { postLedgerTransaction } = require('./ledger.service');

const normalizeCheckoutValue = (value) => {
    if (Array.isArray(value)) {
        return value.map(normalizeCheckoutValue);
    }

    if (value && typeof value === 'object') {
        return Object.keys(value).sort().reduce((result, key) => {
            result[key] = normalizeCheckoutValue(value[key]);
            return result;
        }, {});
    }

    return value;
};

const createError = (message, statusCode = 400) => {
    const error = new Error(message);
    error.statusCode = statusCode;
    return error;
};

const checkout = async ({
    buyerId,
    idempotencyKey,
    shippingAddress
}) => {
    if (!buyerId) {
        throw createError('Buyer authentication is required', 401);
    }

    if (
        typeof idempotencyKey !== 'string' ||
        idempotencyKey.trim().length < 10 ||
        idempotencyKey.trim().length > 150 ||
        !shippingAddress ||
        typeof shippingAddress !== 'object' ||
        Array.isArray(shippingAddress)
    ) {
        throw createError('Valid checkout details and idempotency key are required');
    }

    idempotencyKey = idempotencyKey.trim();

    const userId = String(buyerId);
    const existingOrder = await db('orders')
        .where({ idempotency_key: idempotencyKey })
        .first();

    if (existingOrder) {
        let savedShippingAddress = existingOrder.shipping_address;
        if (typeof savedShippingAddress === 'string') {
            try {
                savedShippingAddress = JSON.parse(savedShippingAddress);
            } catch {
                savedShippingAddress = null;
            }
        }

        const sameBuyer = String(existingOrder.buyer_id) === userId;
        const sameShipping = JSON.stringify(normalizeCheckoutValue(savedShippingAddress)) ===
            JSON.stringify(normalizeCheckoutValue(shippingAddress));

        if (!sameBuyer || !sameShipping) {
            throw createError(
                'Idempotency key has already been used with different checkout details',
                409
            );
        }
    }

    const cart = await Cart.findOne({ user: buyerId })
        .populate('items.product');

    if (!cart || !cart.items || cart.items.length === 0) {
        if (existingOrder) {
            return {
                success: true,
                message: 'Checkout already completed',
                order: existingOrder
            };
        }
        throw createError('Your cart is empty');
    }

    const groupedItems = new Map();

    let totalKobo = 0;

    for (const item of cart.items) {
        const product = item.product;
        const quantity = Number(item.quantity);

        if (
            !product ||
            !Number.isSafeInteger(quantity) ||
            quantity <= 0
        ) {
            throw createError('Invalid cart item');
        }

        if (product.status !== 'active') {
            throw createError(
                `Product ${product.name} is unavailable`
            );
        }

        if (
            !Number.isSafeInteger(product.priceKobo) ||
            product.priceKobo <= 0
        ) {
            throw createError(
                `Invalid price for ${product.name}`
            );
        }

        if (product.stock < quantity) {
            throw createError(
                `Insufficient stock for ${product.name}`,
                409
            );
        }

        const storeId = String(product.store);
        const lineTotal = product.priceKobo * quantity;

        if (!Number.isSafeInteger(lineTotal)) {
            throw createError('Order amount exceeds supported limit');
        }

        totalKobo += lineTotal;

        if (!Number.isSafeInteger(totalKobo)) {
            throw createError('Order total exceeds supported limit');
        }

        if (!groupedItems.has(storeId)) {
            groupedItems.set(storeId, []);
        }

        groupedItems.get(storeId).push({
            product,
            quantity,
            lineTotal
        });
    }

    const storeIds = [...groupedItems.keys()];

    const stores = await VendorStore.find({
        _id: { $in: storeIds },
        status: 'active'
    });

    if (stores.length !== storeIds.length) {
        throw createError(
            'One or more vendor stores are unavailable',
            409
        );
    }

    const checkoutFingerprint = crypto
        .createHash('sha256')
        .update(JSON.stringify({
            buyerId: userId,
            shippingAddress: normalizeCheckoutValue(shippingAddress),
            items: [...groupedItems.entries()]
                .flatMap(([storeId, items]) => items.map(item => ({
                    storeId,
                    productId: String(item.product._id),
                    quantity: item.quantity,
                    unitPriceKobo: item.product.priceKobo
                })))
                .sort((a, b) =>
                    a.storeId.localeCompare(b.storeId) ||
                    a.productId.localeCompare(b.productId)
                )
        }))
        .digest('hex');

    if (existingOrder && existingOrder.checkout_fingerprint !== checkoutFingerprint) {
        throw createError(
            'Idempotency key has already been used with different checkout details',
            409
        );
    }

    if (existingOrder) {
        return {
            success: true,
            message: 'Checkout already completed',
            order: existingOrder
        };
    }

    const reference = `ORD-${crypto.randomUUID()}`;

    const ledgerIdempotencyKey = `checkout:${crypto
        .createHash('sha256')
        .update(idempotencyKey)
        .digest('hex')}`;

    let order;

    await reserveCheckoutStock({
        checkoutKey: idempotencyKey,
        items: [...groupedItems.values()].flatMap(items => items.map(item => ({
            productId: item.product._id,
            quantity: item.quantity
        })))
    });

    try {
        order = await db.transaction(async (trx) => {
            const accounts = await trx('accounts')
                .where(function () {
                    this.where({
                        owner_type: 'user',
                        owner_id: userId,
                        currency: 'NGN'
                    }).orWhere({
                        owner_type: 'system',
                        owner_id: 'PLATFORM_ESCROW',
                        currency: 'NGN'
                    });
                })
                .orderBy('id')
                .forUpdate();

            const buyerAccount = accounts.find(
                account =>
                    account.owner_type === 'user' &&
                    account.owner_id === userId
            );

            const escrowAccount = accounts.find(
                account =>
                    account.owner_type === 'system' &&
                    account.owner_id === 'PLATFORM_ESCROW'
            );

            if (!buyerAccount || !escrowAccount) {
                throw createError(
                    'Buyer wallet or escrow account not found',
                    404
                );
            }

            if (
                buyerAccount.status !== 'active' ||
                escrowAccount.status !== 'active'
            ) {
                throw createError(
                    'Wallet or escrow account is unavailable',
                    409
                );
            }

            
            const duplicate = await trx('orders')
                .where({ idempotency_key: idempotencyKey })
                .first();

            if (duplicate) {
                if (
                    String(duplicate.buyer_id) !== userId ||
                    duplicate.checkout_fingerprint !== checkoutFingerprint
                ) {
                    throw createError(
                        'Idempotency key has already been used with different checkout details',
                        409
                    );
                }

                return duplicate;
            }

            if (
                BigInt(buyerAccount.balance_kobo) <
                BigInt(totalKobo)
            ) {
                throw createError(
                    'Insufficient wallet balance',
                    400
                );
            }

            
            const [createdOrder] = await trx('orders')
                .insert({
                    buyer_id: userId,
                    reference,
                    idempotency_key: idempotencyKey,
                    checkout_fingerprint: checkoutFingerprint,
                    total_kobo: String(totalKobo),
                    currency: 'NGN',
                    status: 'paid',
                    shipping_address: JSON.stringify(shippingAddress)
                })
                .returning('*');

            
            await postLedgerTransaction({
                trx,
                idempotencyKey: ledgerIdempotencyKey,
                reference: `CHECKOUT-${reference}`,
                type: 'ORDER_ESCROW_FUNDING',
                metadata: {
                    orderReference: reference,
                    buyerId: userId,
                    totalKobo: String(totalKobo)
                },
                entries: [
                    {
                        accountId: buyerAccount.id,
                        direction: 'debit',
                        amountKobo: String(totalKobo)
                    },
                    {
                        accountId: escrowAccount.id,
                        direction: 'credit',
                        amountKobo: String(totalKobo)
                    }
                ]
            });
            
            for (const [storeId, items] of groupedItems.entries()) {
                const subtotal = items.reduce(
                    (sum, item) => sum + item.lineTotal,
                    0
                );

                const store = stores.find(
                    entry => String(entry._id) === storeId
                );

                const [subOrder] = await trx('sub_orders')
                    .insert({
                        order_id: createdOrder.id,
                        vendor_id: String(store.owner),
                        store_id: storeId,
                        subtotal_kobo: String(subtotal),
                        platform_fee_kobo: '0',
                        vendor_amount_kobo: String(subtotal),
                        escrow_amount_kobo: String(subtotal),
                        status: 'paid'
                    })
                    .returning('*');

                await trx('order_items').insert(
                    items.map(item => ({
                        sub_order_id: subOrder.id,
                        product_id: String(item.product._id),
                        product_name: item.product.name,
                        unit_price_kobo: String(item.product.priceKobo),
                        quantity: item.quantity,
                        line_total_kobo: String(item.lineTotal)
                    }))
                );
            }

            return createdOrder;
        });
    } catch (error) {
        try {
            await releaseCheckoutStock({ checkoutKey: idempotencyKey });
        } catch (releaseError) {
            console.error(
                'Checkout stock release deferred to reconciliation worker:',
                releaseError.message
            );
        }
        throw error;
    }

    // If the process stops here, the reconciliation worker finds the committed
    // PostgreSQL order and marks the MongoDB reservation as committed.
    try {
        await commitCheckoutStock({
            checkoutKey: idempotencyKey,
            orderReference: order.reference
        });
    } catch (commitError) {
        console.error(
            'Checkout stock commit deferred to reconciliation worker:',
            commitError.message
        );
    }

    let cartCleared = true;

    try {
        await Cart.updateOne(
            { _id: cart._id },
            { $set: { items: [] } }
        );
    } catch (error) {
        cartCleared = false;
    }

    return {
        success: true,
        message: cartCleared
            ? 'Checkout completed successfully'
            : 'Checkout completed successfully, but cart cleanup is pending',
        cartCleared,
        order
    };
};


const getBuyerOrders = async (buyerId) => {
    if (!buyerId) {
        throw createError('Authentication required', 401);
    }

    const orders = await db('orders')
        .where({ buyer_id: String(buyerId) })
        .orderBy('created_at', 'desc');

    return orders;
};

const getVendorOrders = async (vendorId) => {
    if (!vendorId) {
        throw createError('Authentication required', 401);
    }

    const orders = await db('sub_orders')
        .where({ vendor_id: String(vendorId) })
        .orderBy('created_at', 'desc');

    for (const order of orders) {
        order.items = await db('order_items')
            .where({ sub_order_id: order.id });
    }

    return orders;
};


const updateVendorOrderStatus = async ({
    vendorId,
    subOrderId,
    status
}) => {
    if (!vendorId) {
        throw createError('Authentication required', 401);
    }

    const allowedTransitions = {
        paid: 'processing',
        processing: 'shipped',
        shipped: 'delivered'
    };

    if (!['processing', 'shipped', 'delivered'].includes(status)) {
        throw createError('Invalid order status');
    }

    const updatedOrder = await db.transaction(async (trx) => {
        const subOrder = await trx('sub_orders')
            .where({
                id: subOrderId,
                vendor_id: String(vendorId)
            })
            .forUpdate()
            .first();

        if (!subOrder) {
            throw createError('Vendor order not found', 404);
        }

        if (allowedTransitions[subOrder.status] !== status) {
            throw createError(
                `Cannot change order from ${subOrder.status} to ${status}`,
                409
            );
        }

        const now = new Date();

        const updateData = {
            status,
            updated_at: now
        };

        if (status === 'shipped') {
            updateData.shipped_at = now;
        }

        if (status === 'delivered') {
            updateData.delivered_at = now;
            updateData.escrow_release_at = new Date(
                now.getTime() + 72 * 60 * 60 * 1000
            );
        }

        await trx('sub_orders')
            .where({ id: subOrderId })
            .update(updateData);

        const subOrders = await trx('sub_orders')
            .where({ order_id: subOrder.order_id });

        const allDelivered = subOrders.every(
            item =>
                String(item.id) === String(subOrder.id)
                    ? status === 'delivered'
                    : item.status === 'delivered'
        );

        const anyShipped = subOrders.some(
            item =>
                String(item.id) === String(subOrder.id)
                    ? ['shipped', 'delivered'].includes(status)
                    : ['shipped', 'delivered'].includes(item.status)
        );

        const anyProcessing = subOrders.some(
            item =>
                String(item.id) === String(subOrder.id)
                    ? ['processing', 'shipped', 'delivered'].includes(status)
                    : ['processing', 'shipped', 'delivered'].includes(item.status)
        );

        let parentStatus = 'paid';

        if (allDelivered) {
            parentStatus = 'delivered';
        } else if (anyShipped) {
            parentStatus = 'shipped';
        } else if (anyProcessing) {
            parentStatus = 'processing';
        }

        await trx('orders')
            .where({ id: subOrder.order_id })
            .update({
                status: parentStatus,
                updated_at: now
            });

        return trx('sub_orders')
            .where({ id: subOrderId })
            .first();
    });

    if (status === 'delivered') {
        await orderCompletionQueue.add(
            'complete-delivered-order',
            { subOrderId: String(subOrderId) },
            {
                jobId: `complete-suborder-${subOrderId}`,
                delay: 72 * 60 * 60 * 1000
            }
        );
    }

    return updatedOrder;
};

const restoreCancelledOrderStock = async (items, subOrderId) => {
    let restoredCount = 0;

    for (const item of items) {
        const idempotencyKey =
            `cancel-suborder:${subOrderId}:item:${item.id}`;

        const session = await mongoose.startSession();

        try {
            await session.withTransaction(async () => {
                const existing = await StockAdjustment.findOne({
                    idempotencyKey
                }).session(session);

                if (existing) return;

                const result = await Product.updateOne(
                    { _id: item.product_id },
                    { $inc: { stock: item.quantity } },
                    { session }
                );

                if (result.matchedCount !== 1) {
                    throw createError(
                        `Product ${item.product_id} not found`,
                        404
                    );
                }

                await StockAdjustment.create([{
                    idempotencyKey,
                    product: item.product_id,
                    quantity: item.quantity,
                    reason: 'order_cancellation',
                    reference: `CANCEL-${subOrderId}-${item.id}`
                }], { session });

                restoredCount++;
            });
        } finally {
            await session.endSession();
        }
    }

    return {
        restoredCount,
        totalItems: items.length
    };
};

const cancelSubOrder = async ({ buyerId, subOrderId }) => {
    if (!buyerId) {
        throw createError('Authentication required', 401);
    }

    if (!subOrderId) {
        throw createError('Suborder ID is required');
    }

    const userId = String(buyerId);
    let cancelledOrder;
    let items = [];

    cancelledOrder = await db.transaction(async (trx) => {
        const subOrder = await trx('sub_orders')
            .where({ id: subOrderId })
            .forUpdate()
            .first();

        if (!subOrder) {
            throw createError('Order not found', 404);
        }

        const order = await trx('orders')
            .where({
                id: subOrder.order_id,
                buyer_id: userId
            })
            .forUpdate()
            .first();

        if (!order) {
            throw createError('Order not found', 404);
        }

        if (subOrder.status === 'cancelled') {
    items = await trx('order_items')
        .where({ sub_order_id: subOrder.id });

    return {
        subOrder,
        alreadyCancelled: true
    };
        }

        if (!['paid', 'processing'].includes(subOrder.status)) {
            throw createError(
                'Order cannot be cancelled after shipping',
                409
            );
        }

        const escrowAmount = BigInt(subOrder.escrow_amount_kobo);

        if (escrowAmount <= 0n) {
            throw createError('Invalid escrow amount');
        }

        const buyerAccount = await getUserAccount(userId);
        const escrowAccount = await getSystemAccount(
            'PLATFORM_ESCROW'
        );

        if (!buyerAccount || !escrowAccount) {
            throw createError(
                'Wallet or escrow account not found',
                404
            );
        }

        const orderItems = await trx('order_items')
            .where({ sub_order_id: subOrder.id });

        if (orderItems.length === 0) {
            throw createError('Order items not found');
        }

        await postLedgerTransaction({
            trx,
            idempotencyKey: `cancel-suborder-${subOrder.id}`,
            reference: `CANCEL-${order.reference}-${subOrder.id}`,
            type: 'ORDER_CANCELLATION_REFUND',
            metadata: {
                orderId: order.id,
                subOrderId: subOrder.id,
                buyerId: userId
            },
            entries: [
                {
                    accountId: escrowAccount.id,
                    direction: 'debit',
                    amountKobo: escrowAmount.toString()
                },
                {
                    accountId: buyerAccount.id,
                    direction: 'credit',
                    amountKobo: escrowAmount.toString()
                }
            ]
        });

        await trx('sub_orders')
            .where({ id: subOrder.id })
            .update({
                status: 'cancelled',
                updated_at: trx.fn.now()
            });

        const siblingOrders = await trx('sub_orders')
            .where({ order_id: order.id });

        const statuses = siblingOrders.map(item =>
            String(item.id) === String(subOrder.id)
                ? 'cancelled'
                : item.status
        );

        let parentStatus = 'paid';

        if (statuses.every(status => status === 'cancelled')) {
            parentStatus = 'cancelled';
        } else if (
            statuses.every(status =>
                ['completed', 'cancelled', 'refunded'].includes(status)
            )
        ) {
            parentStatus = statuses.includes('refunded')
                ? 'refunded'
                : 'completed';
        } else if (
            statuses.some(status =>
                ['shipped', 'delivered'].includes(status)
            )
        ) {
            parentStatus = 'shipped';
        } else if (statuses.includes('processing')) {
            parentStatus = 'processing';
        }

        await trx('orders')
            .where({ id: order.id })
            .update({
                status: parentStatus,
                updated_at: trx.fn.now()
            });

        items = orderItems;

        return {
            subOrder: {
                ...subOrder,
                status: 'cancelled'
            },
            alreadyCancelled: false
        };
    });

        

    const stockRestoration = await restoreCancelledOrderStock(
    items,
    subOrderId
);

return {
    success: true,
    message: cancelledOrder.alreadyCancelled
        ? 'Order was already cancelled; stock restoration checked'
        : 'Order cancelled and stock restored successfully',
    stockRestored: true,
    stockRestoration,
    order: cancelledOrder.subOrder
};
                
};

module.exports = {
    checkout,
    getBuyerOrders,
    getVendorOrders,
    updateVendorOrderStatus,
    cancelSubOrder
};
