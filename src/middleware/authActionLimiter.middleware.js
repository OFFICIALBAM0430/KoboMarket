const rateLimit = require('express-rate-limit');

const authActionLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 10,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: (req, res) => res.status(429).json({
        success: false,
        error: {
            code: 'TOO_MANY_AUTH_ACTIONS',
            message: 'Too many account security requests. Please try again later.',
            details: []
        }
    })
});

module.exports = { authActionLimiter };
