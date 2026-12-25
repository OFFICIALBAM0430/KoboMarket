const adminService = require('../services/admin.service');

const handle = (res, error) => res.status(error.statusCode || 500).json({
    success: false,
    message: error.message || 'Administrator request failed'
});

const getOverview = async (req, res) => {
    try { return res.json({ success: true, data: await adminService.getOverview() }); }
    catch (error) { console.error('Admin overview error:', error); return handle(res, error); }
};
const listUsers = async (req, res) => {
    try { return res.json({ success: true, ...(await adminService.listUsers(req.query)) }); }
    catch (error) { console.error('Admin users error:', error); return handle(res, error); }
};
const updateUserStatus = async (req, res) => {
    try {
        const data = await adminService.updateUserStatus({
            userId: req.params.userId, adminId: req.user._id,
            status: req.body.status, reason: req.body.reason,
            request: { ip: req.ip, userAgent: req.get('user-agent') }
        });
        return res.json({ success: true, message: 'User account status updated', data });
    } catch (error) { return handle(res, error); }
};
const listProducts = async (req, res) => {
    try { return res.json({ success: true, ...(await adminService.listProducts(req.query)) }); }
    catch (error) { console.error('Admin products error:', error); return handle(res, error); }
};
const moderateProduct = async (req, res) => {
    try {
        const data = await adminService.moderateProduct({ productId: req.params.productId, status: req.body.status,
            adminId: req.user._id, request: { ip: req.ip, userAgent: req.get('user-agent') } });
        return res.json({ success: true, message: 'Product moderation status updated', data });
    } catch (error) { return handle(res, error); }
};
const listVendors = async (req, res) => {
    try { return res.json({ success: true, ...(await adminService.listVendors(req.query)) }); }
    catch (error) { console.error('Admin vendors error:', error); return handle(res, error); }
};
const listOrders = async (req, res) => {
    try { return res.json({ success: true, ...(await adminService.listOrders(req.query)) }); }
    catch (error) { console.error('Admin orders error:', error); return handle(res, error); }
};

const listCategories = async (req, res) => {
    try { return res.json({ success: true, ...(await adminService.listCategories()) }); }
    catch (error) { console.error('Admin categories error:', error); return handle(res, error); }
};
const createCategory = async (req, res) => {
    try {
        const data = await adminService.createCategory({
            name: req.body.name, description: req.body.description,
            adminId: req.user._id, request: { ip: req.ip, userAgent: req.get('user-agent') }
        });
        return res.status(201).json({ success: true, message: 'Category created', data });
    } catch (error) { return handle(res, error); }
};
const updateCategory = async (req, res) => {
    try {
        const data = await adminService.updateCategory({
            categoryId: req.params.categoryId, name: req.body.name,
            description: req.body.description, adminId: req.user._id,
            request: { ip: req.ip, userAgent: req.get('user-agent') }
        });
        return res.json({ success: true, message: 'Category updated', data });
    } catch (error) { return handle(res, error); }
};
const deleteCategory = async (req, res) => {
    try {
        const data = await adminService.deleteCategory({
            categoryId: req.params.categoryId, adminId: req.user._id,
            request: { ip: req.ip, userAgent: req.get('user-agent') }
        });
        return res.json({ success: true, message: 'Category deleted', data });
    } catch (error) { return handle(res, error); }
};

const listActivity = async (req, res) => {
    try { return res.json({ success: true, ...(await adminService.listActivity(req.query)) }); }
    catch (error) { console.error('Admin activity error:', error); return handle(res, error); }
};
const listPayouts = async (req, res) => {
    try { return res.json({ success: true, ...(await adminService.listPayouts(req.query)) }); }
    catch (error) { console.error('Admin payouts error:', error); return handle(res, error); }
};

module.exports = { getOverview, listUsers, updateUserStatus, listProducts, moderateProduct, listVendors, listOrders, listPayouts, listActivity, listCategories, createCategory, updateCategory, deleteCategory };
