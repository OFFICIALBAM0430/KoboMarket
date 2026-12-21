require('dotenv').config();

const { Worker, Queue } = require('bullmq');
const redis = require('../config/redis');
const db = require('../config/postgres');
const { reconcileStaleCheckoutStock } = require('../services/checkoutStock.service');

const QUEUE_NAME = 'checkoutStockReconciliationQueue';
const queue = new Queue(QUEUE_NAME, { connection: redis });

const worker = new Worker(
    QUEUE_NAME,
    async () => reconcileStaleCheckoutStock({ db, olderThanMinutes: 30 }),
    { connection: redis }
);

queue.add(
    'reconcile-stale-checkout-stock',
    {},
    {
        jobId: 'reconcile-stale-checkout-stock-repeat',
        repeat: { every: 60 * 1000 },
        removeOnComplete: 20,
        removeOnFail: 100
    }
).catch(error => {
    console.error('Unable to schedule checkout stock reconciliation:', error);
});

queue.on('error', error => {
    console.error('Checkout stock reconciliation queue error:', error.message);
});

worker.on('failed', (job, error) => {
    console.error('Checkout stock reconciliation failed:', error.message);
});
worker.on('error', error => {
    console.error('Checkout stock worker error:', error);
});

worker.scheduleQueue = queue;

module.exports = worker;
