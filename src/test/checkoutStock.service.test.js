jest.mock('mongoose', () => ({
    startSession: jest.fn(),
    isValidObjectId: jest.fn(() => true)
}));
jest.mock('../models/product.model', () => ({
    updateOne: jest.fn()
}));
jest.mock('../models/checkoutStockReservation.model', () => ({
    findOne: jest.fn(),
    create: jest.fn(),
    updateMany: jest.fn(),
    updateOne: jest.fn(),
    distinct: jest.fn(),
    find: jest.fn()
}));

const mongoose = require('mongoose');
const Product = require('../models/product.model');
const Reservation = require('../models/checkoutStockReservation.model');
const {
    reserveCheckoutStock,
    commitCheckoutStock,
    releaseCheckoutStock,
    reconcileStaleCheckoutStock
} = require('../services/checkoutStock.service');

const makeSession = () => ({
    withTransaction: jest.fn(async callback => callback()),
    endSession: jest.fn()
});

describe('checkoutStock.service', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        mongoose.startSession.mockResolvedValue(makeSession());
        Reservation.findOne.mockReturnValue({
            session: jest.fn().mockResolvedValue(null)
        });
        Product.updateOne.mockResolvedValue({ matchedCount: 1, modifiedCount: 1 });
        Reservation.create.mockResolvedValue([]);
        Reservation.updateOne.mockResolvedValue({ modifiedCount: 1 });
        Reservation.updateMany.mockResolvedValue({ modifiedCount: 1 });
    });

    test('reserves product stock and records reservation in one Mongo transaction', async () => {
        await expect(reserveCheckoutStock({
            checkoutKey: 'checkout-key-123',
            items: [{ productId: '507f1f77bcf86cd799439011', quantity: 2 }]
        })).resolves.toEqual({ reservedCount: 1 });

        expect(Product.updateOne).toHaveBeenCalledWith(
            expect.objectContaining({ stock: { $gte: 2 } }),
            { $inc: { stock: -2 } },
            expect.objectContaining({ session: expect.any(Object) })
        );
        expect(Reservation.create).toHaveBeenCalledWith(
            [expect.objectContaining({
                checkoutKey: 'checkout-key-123',
                quantity: 2,
                status: 'reserved'
            })],
            expect.objectContaining({ session: expect.any(Object) })
        );
    });

    test('rejects when stock cannot be reserved', async () => {
        Product.updateOne.mockResolvedValue({ matchedCount: 1, modifiedCount: 0 });

        await expect(reserveCheckoutStock({
            checkoutKey: 'checkout-key-123',
            items: [{ productId: '507f1f77bcf86cd799439011', quantity: 2 }]
        })).rejects.toMatchObject({ statusCode: 409 });

        expect(Reservation.create).not.toHaveBeenCalled();
    });

    test('marks reservations committed after PostgreSQL order commit', async () => {
        await commitCheckoutStock({
            checkoutKey: 'checkout-key-123',
            orderReference: 'ORD-123'
        });

        expect(Reservation.updateMany).toHaveBeenCalledWith(
            { checkoutKey: 'checkout-key-123', status: 'reserved' },
            { $set: { status: 'committed', orderReference: 'ORD-123' } }
        );
    });

    test('refuses to release stock when the checkout key is missing', async () => {
        await expect(releaseCheckoutStock({})).rejects.toThrow('A valid checkout key is required');
        expect(mongoose.startSession).not.toHaveBeenCalled();
    });

    test('rejects unsafe stale reservation thresholds', async () => {
        await expect(reconcileStaleCheckoutStock({
            db: jest.fn(),
            olderThanMinutes: 0
        })).rejects.toThrow('between 1 and 1440 minutes');
        expect(Reservation.distinct).not.toHaveBeenCalled();
    });

    test('restores stock and marks reservation released atomically', async () => {
        const reservation = {
            _id: 'reservation-1',
            product: '507f1f77bcf86cd799439011',
            quantity: 2
        };
        Reservation.find.mockReturnValue({
            session: jest.fn().mockResolvedValue([reservation])
        });
        Reservation.updateOne.mockResolvedValue({ modifiedCount: 1 });

        await expect(releaseCheckoutStock({
            checkoutKey: 'checkout-key-123'
        })).resolves.toBe(1);

        expect(Product.updateOne).toHaveBeenCalledWith(
            { _id: reservation.product },
            { $inc: { stock: 2 } },
            expect.objectContaining({ session: expect.any(Object) })
        );
    });

    test('reconciles stale reservations against PostgreSQL orders', async () => {
        Reservation.distinct.mockResolvedValue(['checkout-with-order']);
        const pg = jest.fn().mockReturnValue({
            where: jest.fn().mockReturnValue({
                first: jest.fn().mockResolvedValue({ reference: 'ORD-1' })
            })
        });
        await reconcileStaleCheckoutStock({ db: pg, olderThanMinutes: 10 });

        expect(Reservation.updateMany).toHaveBeenCalledWith(
            { checkoutKey: 'checkout-with-order', status: 'reserved' },
            { $set: { status: 'committed', orderReference: 'ORD-1' } }
        );
    });
});
