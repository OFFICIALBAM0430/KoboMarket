jest.mock('../queues/orderCompletion.queue', () => ({
    orderCompletionQueue: { add: jest.fn() }
}));

const request = require('supertest');
const app = require('../app');

describe('KoboMarket API Tests', () => {
    describe('API Health', () => {
        it('should confirm that the API is running', async () => {
            const response = await request(app).get('/');
            expect(response.statusCode).toBe(200);
            expect(response.text).toBe('Kobomarket API is running');
        });
    });

    describe('HTTP security controls', () => {
        it('allows only configured browser origins when an allowlist is set', async () => {
            const previous = process.env.CORS_ORIGINS;
            process.env.CORS_ORIGINS = 'https://shop.example.com, https://admin.example.com';
            try {
                const allowed = await request(app).get('/').set('Origin', 'https://shop.example.com');
                const blocked = await request(app).get('/').set('Origin', 'https://attacker.example');
                expect(allowed.headers['access-control-allow-origin']).toBe('https://shop.example.com');
                expect(blocked.headers['access-control-allow-origin']).toBeUndefined();
            } finally {
                if (previous === undefined) delete process.env.CORS_ORIGINS;
                else process.env.CORS_ORIGINS = previous;
            }
        });

        it('rejects request bodies larger than 256kb', async () => {
            const response = await request(app)
                .post('/api/v1/auth/login')
                .set('Content-Type', 'application/json')
                .send({ email: 'buyer@example.com', password: 'x'.repeat(270 * 1024) });
            expect(response.statusCode).toBe(413);
            expect(response.body.error.code).toBe('PAYLOAD_TOO_LARGE');
        });

        it('does not expose the Express fingerprint header', async () => {
            const response = await request(app).get('/');
            expect(response.headers['x-powered-by']).toBeUndefined();
            expect(response.headers['x-content-type-options']).toBe('nosniff');
        });
    });

    describe('Authentication Validation', () => {
        const validationTests = [
            { name: 'registration', path: '/api/v1/auth/register' },
            { name: 'login', path: '/api/v1/auth/login' },
            { name: 'email verification', path: '/api/v1/auth/verify-email' },
            { name: 'token refresh', path: '/api/v1/auth/refresh-token' },
            { name: 'forgot password', path: '/api/v1/auth/forgot-password' },
            { name: 'password reset', path: '/api/v1/auth/reset-password' }
        ];

        it('rejects login passwords that exceed the supported length', async () => {
            const response = await request(app)
                .post('/api/v1/auth/login')
                .send({ email: 'buyer@example.com', password: 'x'.repeat(129) });
            expect(response.statusCode).toBe(400);
            expect(response.body.error.details.some(item => item.field === 'password')).toBe(true);
        });

        it.each(validationTests)('should reject $name requests with missing fields', async ({ path }) => {
            const response = await request(app).post(path).send({});
            expect(response.statusCode).toBe(400);
            expect(response.body.success).toBe(false);
            expect(response.body.error.code).toBe('VALIDATION_ERROR');
        });
    });

    describe('Authorization Protection', () => {
        const protectedEndpoints = [
            { name: 'wallet', path: '/api/v1/wallet' },
            { name: 'cart', path: '/api/v1/cart' },
            { name: 'buyer orders', path: '/api/v1/orders/my-orders' },
            { name: 'vendor orders', path: '/api/v1/orders/vendor-orders' },
            { name: 'vendor products', path: '/api/v1/products/mine' }
        ];

        it.each(protectedEndpoints)('should reject unauthenticated access to $name', async ({ path }) => {
            const response = await request(app).get(path);
            expect(response.statusCode).toBe(401);
            expect(response.body.success).toBe(false);
        });
    });
});
