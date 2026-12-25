const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const morgan = require('morgan');

const authRoutes = require('./routes/auth.routes');
const walletRoutes = require('./routes/wallet.routes');
const payoutRoutes = require('./routes/payout.routes');
const vendorRoutes = require('./routes/vendor.routes');
const productRoutes = require('./routes/product.routes');
const adminVendorRoutes = require('./routes/adminVendor.routes');
const adminRoutes = require('./routes/admin.routes');
const cartRoutes = require('./routes/cart.routes');
const reviewRoutes = require('./routes/review.routes');
const paystackWebhookRoutes = require('./routes/paystackWebhook.routes');
const orderRoutes = require('./routes/order.routes');
const disputeRoutes = require('./routes/dispute.routes');
const { swaggerUi, swaggerSpec } = require('./config/swagger');

const app = express();

// Trust only the configured number of reverse proxies; never trust arbitrary forwarded hops.
const trustProxySetting = process.env.TRUST_PROXY;
const trustProxy = trustProxySetting === 'false'
    ? false
    : trustProxySetting !== undefined && trustProxySetting !== ''
        ? (Number.isInteger(Number(trustProxySetting)) && Number(trustProxySetting) >= 0 ? Number(trustProxySetting) : false)
        : false;
app.set('trust proxy', trustProxy);

app.disable('x-powered-by');
app.use(helmet());
app.use(cors({
    origin(origin, callback) {
        const allowedOrigins = String(process.env.CORS_ORIGINS || '')
            .split(',')
            .map(value => value.trim())
            .filter(Boolean);

        if (!origin || allowedOrigins.length === 0 || allowedOrigins.includes(origin)) {
            return callback(null, true);
        }
        return callback(null, false);
    },
    credentials: false,
    maxAge: 600,
    methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'Idempotency-Key', 'X-Paystack-Signature']
}));

// Webhooks must receive exact raw bytes before JSON parsing for signature verification.
app.use('/api/v1/webhooks/paystack', paystackWebhookRoutes);
app.use(express.json({ limit: '256kb' }));
app.use(express.urlencoded({ extended: true, limit: '256kb', parameterLimit: 100 }));
app.use(morgan(process.env.NODE_ENV === 'production' ? 'combined' : 'dev'));

app.get('/', (req, res) => {
    res.send('Kobomarket API is running');
});

app.use('/api/v1/auth', authRoutes);
app.use('/api/v1/wallet', walletRoutes);
app.use('/api/v1/payouts', payoutRoutes);
app.use('/api/v1/vendors', vendorRoutes);
app.use('/api/v1/products', productRoutes);
app.use('/api/v1/admin', adminRoutes);
app.use('/api/v1/admin/vendors', adminVendorRoutes);
app.use('/api/v1/cart', cartRoutes);
app.use('/api/v1', reviewRoutes);
app.use('/api/v1/orders', orderRoutes);
app.use('/api/v1/disputes', disputeRoutes);
app.use('/api-docs', swaggerUi.serve, swaggerUi.setup(swaggerSpec));

app.use((error, req, res, next) => {
    if (res.headersSent) return next(error);

    if (error.status === 413 || error.type === 'entity.too.large') {
        return res.status(413).json({
            success: false,
            error: { code: 'PAYLOAD_TOO_LARGE', message: 'Request body exceeds the 256kb limit' }
        });
    }

    if (error.status === 400 && error.type === 'entity.parse.failed') {
        return res.status(400).json({
            success: false,
            error: { code: 'INVALID_JSON', message: 'Request body contains invalid JSON' }
        });
    }

    console.error('Unhandled request error:', error);
    return res.status(500).json({
        success: false,
        error: { code: 'INTERNAL_SERVER_ERROR', message: 'An unexpected server error occurred' }
    });
});

module.exports = app;
