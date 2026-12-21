jest.mock('../queues/email.queue', () => ({ add: jest.fn() }));
const emailQueue = require('../queues/email.queue');
const { sendVerificationEmail } = require('../services/emailVerification.service');

describe('emailVerification.service', () => {
  beforeEach(() => jest.clearAllMocks());
  test('queues a verification email with the supplied code', async () => {
    emailQueue.add.mockResolvedValue({ id: 'job-1' });
    await expect(sendVerificationEmail('buyer@example.com', '123456')).resolves.toBe(true);
    expect(emailQueue.add).toHaveBeenCalledWith('emailVerification', expect.objectContaining({
      to: 'buyer@example.com',
      subject: 'Verify Your KoboMarket Account',
      text: expect.stringContaining('123456'),
      html: expect.stringContaining('123456')
    }));
  });
  test('propagates queue errors', async () => {
    emailQueue.add.mockRejectedValue(new Error('Redis unavailable'));
    await expect(sendVerificationEmail('buyer@example.com', '123456')).rejects.toThrow('Redis unavailable');
  });
});