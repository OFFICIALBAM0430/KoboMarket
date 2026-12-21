require('dotenv').config();

const connectMongoDB = require('../config/mongodb');
const db = require('../config/postgres');
const redis = require('../config/redis');

const startWorkers = async () => {
    try {
        await connectMongoDB();
        await db.raw('SELECT 1');
        await redis.ping();

        require('./email.worker');
        require('./orderCompletion.worker');
        require('./checkoutStock.worker');

        console.log('KoboMarket background workers started');
    } catch (error) {
        console.error('KoboMarket worker startup failed:', error.message);
        await db.destroy().catch(() => {});
        await redis.quit().catch(() => {});
        process.exit(1);
    }
};

startWorkers();
