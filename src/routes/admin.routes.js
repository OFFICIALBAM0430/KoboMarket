const express = require('express');
const router = express.Router();
const { protect } = require('../middleware/auth.middleware');
const { authorize } = require('../middleware/role.middleware');
const controller = require('../controllers/admin.controller');

router.use(protect, authorize('admin'));

router.get('/overview', controller.getOverview);
router.get('/users', controller.listUsers);
router.patch('/users/:userId/status', controller.updateUserStatus);
router.get('/products', controller.listProducts);
router.patch('/products/:productId/moderation', controller.moderateProduct);
router.get('/vendors', controller.listVendors);
router.get('/orders', controller.listOrders);
router.get('/payouts', controller.listPayouts);
router.get('/activity', controller.listActivity);
router.get('/categories', controller.listCategories);
router.post('/categories', controller.createCategory);
router.patch('/categories/:categoryId', controller.updateCategory);
router.delete('/categories/:categoryId', controller.deleteCategory);

module.exports = router;
