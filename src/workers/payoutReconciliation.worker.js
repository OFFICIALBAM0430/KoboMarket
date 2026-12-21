require('dotenv').config();

const { Queue, Worker } = require('bullmq');
const redis = require('../config/redis');
const { reconcileStalePayouts } = require('../services/payoutReconciliation.service');

const queue = new Queue('payoutReconciliationQueue', {
    connection: redis,
    defaultJobOptions: {
        attempts: 3,
        backoff: { type: 'exponential', delay: 30000 },
        removeOnComplete: 20,
        removeOnFail: 100
    }
});

const worker = new Worker(
    'payoutReconciliationQueue',
    async (job) => reconcileStalePayouts({
        olderThanMinutes: job.data?.olderThanMinutes || 15,
        limit: job.data?.limit || 10
    }),
    {
        connection: redis,
        concurrency: 1,
        limiter: { max: 2, duration: 1000 }
    }
);

queue.add(
    'reconcile-stale-payouts',
    { olderThanMinutes: 15, limit: 10 },
    {
        jobId: 'stale-payout-reconciliation',
        repeat: { every: 10 * 60 * 1000 }
    }
).catch(error => {
    console.error('Unable to schedule payout reconciliation:', error.message);
});

queue.on('error', error => {
    console.error('Payout reconciliation queue error:', error.message);
});

worker.on('completed', job => {
    console.log(`Payout reconciliation job ${job.id} completed`);
});

worker.on('failed', (job, error) => {
    console.error(`Payout reconciliation job ${job?.id} failed:`, error.message);
});

worker.on('error', error => {
    console.error('Payout reconciliation worker error:', error.message);
});

module.exports = Object.assign(worker, { scheduleQueue: queue });
