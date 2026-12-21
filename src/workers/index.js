require('dotenv').config();

require('./email.worker');
require('./orderCompletion.worker');
require('./checkoutStock.worker');

console.log('KoboMarket background workers started');
