require('dotenv').config();

const path = require('path');

const databaseConfig = {
    client: 'pg',
    connection: {
        host: process.env.PGHOST,
        port: Number(process.env.PGPORT || 5432),
        database: process.env.PGDATABASE,
        user: process.env.PGUSER,
        password: process.env.PGPASSWORD,
        ...(process.env.PGSSL === 'true'
            ? { ssl: { rejectUnauthorized: false } }
            : {}),
    },
    pool: {
        min: 2,
        max: 10,
    },
    migrations: {
        directory: path.resolve(__dirname, 'database/migrations'),
    },
    seeds: {
        directory: path.resolve(__dirname, 'database/seeds'),
    },
};

module.exports = {
    development: databaseConfig,
    production: databaseConfig,
};
