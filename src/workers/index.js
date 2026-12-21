require('dotenv').config();

require('./email.worker');
require('./orderCompletion.worker');

console.log('KoboMarket background workers started');
