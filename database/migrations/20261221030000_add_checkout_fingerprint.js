exports.up = async function (knex) {
    await knex.schema.alterTable('orders', (table) => {
        table.string('checkout_fingerprint', 64);
    });

    await knex.raw(
        "CREATE INDEX orders_checkout_fingerprint_idx ON orders (checkout_fingerprint)"
    );
};

exports.down = async function (knex) {
    await knex.raw('DROP INDEX IF EXISTS orders_checkout_fingerprint_idx');
    await knex.schema.alterTable('orders', (table) => {
        table.dropColumn('checkout_fingerprint');
    });
};
