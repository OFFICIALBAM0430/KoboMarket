const mongoose = require('mongoose');

const checkoutStockReservationSchema = new mongoose.Schema({
    checkoutKey: {
        type: String,
        required: true
    },
    product: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Product',
        required: true
    },
    quantity: {
        type: Number,
        required: true,
        min: 1,
        validate: Number.isSafeInteger
    },
    status: {
        type: String,
        enum: ['reserved', 'committed', 'released'],
        default: 'reserved',
        required: true
    },
    orderReference: {
        type: String,
        default: null
    }
}, {
    timestamps: true,
    versionKey: false
});

checkoutStockReservationSchema.index(
    { checkoutKey: 1, product: 1 },
    { unique: true }
);
checkoutStockReservationSchema.index({ status: 1, createdAt: 1 });

module.exports = mongoose.model(
    'CheckoutStockReservation',
    checkoutStockReservationSchema
);
