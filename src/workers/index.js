require('dotenv').config();

const mongoose = require('mongoose');
const connectMongoDB = require('../config/mongodb');
const db = require('../config/postgres');
const redis = require('../config/redis');

let workers = [];
let queues = [];
let shuttingDown = false;

const shutdown = async (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`KoboMarket workers shutting down after ${signal}`);

    const workerResults = await Promise.allSettled(workers.map(worker => worker.close()));
    workerResults.filter(result => result.status === 'rejected')
        .forEach(result => console.error('Worker shutdown error:', result.reason?.message));

    const queueResults = await Promise.allSettled(queues.map(queue => queue.close()));
    queueResults.filter(result => result.status === 'rejected')
        .forEach(result => console.error('Queue shutdown error:', result.reason?.message));

    await Promise.allSettled([
        db.destroy(),
        redis.quit(),
        mongoose.disconnect()
    ]);

    process.exit(0);
};

process.once('SIGTERM', () => shutdown('SIGTERM'));
process.once('SIGINT', () => shutdown('SIGINT'));

const startWorkers = async () => {
    try {
        await connectMongoDB();
        await db.raw('SELECT 1');
        await redis.ping();

        workers.push(require('./email.worker'));
        workers.push(require('./orderCompletion.worker'));
        workers.push(require('./checkoutStock.worker'));
        workers.push(require('./payoutReconciliation.worker'));
        queues = workers.map(worker => worker.scheduleQueue).filter(Boolean);

        console.log('KoboMarket background workers started');
    } catch (error) {
        console.error('KoboMarket worker startup failed:', error.message);
        const workerQueues = [
            ...queues,
            ...workers.map(worker => worker.scheduleQueue).filter(Boolean)
        ];
        await Promise.allSettled([
            ...workers.map(worker => worker.close()),
            ...workerQueues.map(queue => queue.close()),
            db.destroy(),
            redis.quit(),
            mongoose.disconnect()
        ]);
        process.exit(1);
    }
};

startWorkers();
