jest.mock('../queues/email.queue', () => ({ add: jest.fn() }));
const emailQueue = require('../queues/email.queue');
const { sendPasswordResetEmail } = require('../services/passwordReset.service');

describe('passwordReset.service', () => {
  beforeEach(() => { jest.clearAllMocks(); process.env.FRONTEND_URL = 'https://kobomarket.example'; });
  test('queues a password reset email with an encoded email address and token', async () => {
    emailQueue.add.mockResolvedValue({ id: 'job-2' });
    await expect(sendPasswordResetEmail('buyer+test@example.com', 'reset-token')).resolves.toBe(true);
    expect(emailQueue.add).toHaveBeenCalledWith('passwordReset', expect.objectContaining({
      to: 'buyer+test@example.com',
      subject: 'KoboMarket Password Reset',
      text: expect.stringContaining('reset-token'),
      html: expect.stringContaining('buyer%2Btest%40example.com')
    }));
  });
  test('propagates queue errors', async () => {
    emailQueue.add.mockRejectedValue(new Error('Queue unavailable'));
    await expect(sendPasswordResetEmail('buyer@example.com', 'token')).rejects.toThrow('Queue unavailable');
  });
});