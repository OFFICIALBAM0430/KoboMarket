jest.mock('jsonwebtoken', () => ({ verify: jest.fn() }));
jest.mock('../models/user.model', () => ({
    findById: jest.fn()
}));

const jwt = require('jsonwebtoken');
const User = require('../models/user.model');
const { protect } = require('../middleware/auth.middleware');

const makeResponse = () => ({
    status: jest.fn().mockReturnThis(),
    json: jest.fn().mockReturnThis()
});

describe('auth middleware', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        process.env.JWT_ACCESS_SECRET = 'test-access-secret';
    });

    test('verifies access tokens using the explicitly allowed HS256 algorithm', async () => {
        const user = {
            _id: 'user-1',
            tokenVersion: 3,
            accountStatus: 'active',
            isEmailVerified: true
        };
        jwt.verify.mockReturnValue({
            userId: 'user-1',
            tokenVersion: 3,
            tokenType: 'access'
        });
        User.findById.mockReturnValue({
            select: jest.fn().mockResolvedValue(user)
        });

        const req = { headers: { authorization: 'Bearer valid-token' } };
        const res = makeResponse();
        const next = jest.fn();

        await protect(req, res, next);

        expect(jwt.verify).toHaveBeenCalledWith(
            'valid-token',
            'test-access-secret',
            { algorithms: ['HS256'] }
        );
        expect(req.user).toBe(user);
        expect(next).toHaveBeenCalledTimes(1);
        expect(res.status).not.toHaveBeenCalled();
    });

    test('rejects refresh tokens on protected access-token routes', async () => {
        jwt.verify.mockReturnValue({ userId: 'user-1', tokenType: 'refresh' });
        const res = makeResponse();
        const next = jest.fn();

        await protect(
            { headers: { authorization: 'Bearer refresh-token' } },
            res,
            next
        );

        expect(res.status).toHaveBeenCalledWith(401);
        expect(next).not.toHaveBeenCalled();
    });

    test('rejects users whose token version has been revoked', async () => {
        jwt.verify.mockReturnValue({
            userId: 'user-1',
            tokenVersion: 1,
            tokenType: 'access'
        });
        User.findById.mockReturnValue({
            select: jest.fn().mockResolvedValue({
                _id: 'user-1',
                tokenVersion: 2,
                accountStatus: 'active',
                isEmailVerified: true
            })
        });
        const res = makeResponse();
        const next = jest.fn();

        await protect(
            { headers: { authorization: 'Bearer old-token' } },
            res,
            next
        );

        expect(res.status).toHaveBeenCalledWith(401);
        expect(next).not.toHaveBeenCalled();
    });
});
