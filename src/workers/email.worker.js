require('dotenv').config();

const { Worker } = require('bullmq');
const redis = require('../config/redis');
const sendEmail = require('../utils/sendEmail');

const emailWorker = new Worker('emailQueue', async (job) => {
    const { to, subject, text, html, message } = job.data;

    const result = await sendEmail({
        to,
        subject,
        text: text || message,
        html
    });

    return {
        success: true,
        messageId: result.messageId
    };
}, {
    connection: redis,
    concurrency: Number(process.env.EMAIL_WORKER_CONCURRENCY || 5)
});

emailWorker.on('completed', (job) => {
    console.log(`Email job ${job.id} completed`);
});

emailWorker.on('failed', (job, error) => {
    console.error(
        `Email job ${job?.id || 'unknown'} failed after ${job?.attemptsMade || 0} attempts:`,
        error.message
    );
});

emailWorker.on('error', (error) => {
    console.error('Email worker error:', error.message);
});

console.log('KoboMarket email worker is running');

module.exports = emailWorker;
