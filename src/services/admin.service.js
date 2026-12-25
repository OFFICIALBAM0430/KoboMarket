const mongoose = require('mongoose');
const db = require('../config/postgres');
const User = require('../models/user.model');
const RefreshToken = require('../models/refreshToken.model');
const VendorStore = require('../models/vendorStore.model');
const Product = require('../models/product.model');
const AdminActivity = require('../models/adminActivity.model');
const Category = require('../models/category.model');

const createError = (message, statusCode = 400) => {
    const error = new Error(message);
    error.statusCode = statusCode;
    return error;
};

const escapeRegex = (value) => String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const parsePage = (value, fallback, maximum) => {
    const parsed = Number.parseInt(value, 10);
    return Number.isInteger(parsed) && parsed > 0 ? Math.min(parsed, maximum) : fallback;
};

const getOverview = async () => {
    const [
        totalUsers, activeUsers, suspendedUsers,
        totalVendors, pendingVendors, activeVendors,
        totalProducts, activeProducts,
        orderStats, payoutStats, disputeStats
    ] = await Promise.all([
        User.countDocuments(),
        User.countDocuments({ accountStatus: 'active' }),
        User.countDocuments({ accountStatus: 'suspended' }),
        VendorStore.countDocuments(),
        VendorStore.countDocuments({ status: 'pending' }),
        VendorStore.countDocuments({ status: 'active' }),
        Product.countDocuments(),
        Product.countDocuments({ status: 'active' }),
        db('orders').select(
            db.raw('COUNT(*)::int AS count'),
            db.raw("COUNT(*) FILTER (WHERE status IN ('paid','processing','shipped','delivered','completed'))::int AS active_count"),
            db.raw("COALESCE(SUM(total_kobo) FILTER (WHERE status IN ('paid','processing','shipped','delivered','completed')), 0)::text AS gross_sales_kobo")
        ).first(),
        db('payout_requests').select(
            db.raw('COUNT(*)::int AS count'),
            db.raw("COUNT(*) FILTER (WHERE status IN ('pending','processing'))::int AS pending_count"),
            db.raw("COALESCE(SUM(amount_kobo) FILTER (WHERE status = 'paid'), 0)::text AS paid_amount_kobo")
        ).first(),
        db('disputes').where({ status: 'open' }).count('* as count').first()
    ]);

    return {
        users: { total: totalUsers, active: activeUsers, suspended: suspendedUsers },
        vendors: { total: totalVendors, pending: pendingVendors, active: activeVendors },
        products: { total: totalProducts, active: activeProducts },
        orders: {
            total: Number(orderStats?.count || 0),
            active: Number(orderStats?.active_count || 0),
            grossSalesKobo: String(orderStats?.gross_sales_kobo || '0')
        },
        payouts: {
            total: Number(payoutStats?.count || 0),
            pending: Number(payoutStats?.pending_count || 0),
            paidAmountKobo: String(payoutStats?.paid_amount_kobo || '0')
        },
        openDisputes: Number(disputeStats?.count || 0)
    };
};

const listUsers = async (query = {}) => {
    const page = parsePage(query.page, 1, 100000);
    const limit = parsePage(query.limit, 20, 100);
    const filter = {};
    if (query.status && ['active', 'suspended', 'deactivated'].includes(query.status)) {
        filter.accountStatus = query.status;
    }
    if (query.role && ['buyer', 'vendor', 'admin'].includes(query.role)) {
        filter.roles = query.role;
    }
    if (query.search) {
        const search = new RegExp(escapeRegex(String(query.search).trim().slice(0, 100)), 'i');
        filter.$or = [{ firstName: search }, { lastName: search }, { email: search }];
    }
    const [users, total] = await Promise.all([
        User.find(filter).select('firstName lastName email roles accountStatus isEmailVerified lastLoginAt createdAt')
            .sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
        User.countDocuments(filter)
    ]);
    return { data: users, pagination: { page, limit, total, pages: Math.ceil(total / limit) } };
};

const updateUserStatus = async ({ userId, adminId, status, reason, request = {} }) => {
    if (!mongoose.Types.ObjectId.isValid(userId)) throw createError('Invalid user ID');
    if (!['active', 'suspended', 'deactivated'].includes(status)) throw createError('Invalid account status');
    if (String(userId) === String(adminId)) throw createError('Administrators cannot change their own account status', 409);
    if (typeof reason !== 'string' || reason.trim().length < 3 || reason.trim().length > 500) {
        throw createError('A reason between 3 and 500 characters is required');
    }
    const target = await User.findById(userId).select('_id roles accountStatus');
    if (!target) throw createError('User not found', 404);
    if (target.roles.includes('admin')) throw createError('Administrator accounts cannot be suspended from this screen', 403);
    const previousStatus = target.accountStatus;
    target.accountStatus = status;
    await target.save();
    if (status !== 'active') {
        await RefreshToken.updateMany({ userId: target._id, revokedAt: null }, { $set: { revokedAt: new Date() } });
        await User.updateOne({ _id: target._id }, { $inc: { tokenVersion: 1 } });
    }
    await AdminActivity.create({
        actor: adminId,
        action: `user.${status}`,
        targetType: 'user',
        targetId: String(target._id),
        details: { reason: reason.trim(), previousStatus, newStatus: status },
        ipAddress: request.ip || null,
        userAgent: request.userAgent || null
    });
    return { id: target._id, accountStatus: target.accountStatus, reason: reason.trim() };
};

const listProducts = async (query = {}) => {
    const page = parsePage(query.page, 1, 100000);
    const limit = parsePage(query.limit, 20, 100);
    const filter = {};
    if (query.status && ['draft', 'active', 'archived'].includes(query.status)) filter.status = query.status;
    if (query.category) filter.category = String(query.category).trim().toLowerCase().slice(0, 100);
    if (query.search) {
        const search = new RegExp(escapeRegex(String(query.search).trim().slice(0, 100)), 'i');
        filter.$or = [{ name: search }, { description: search }, { category: search }];
    }
    const [products, total] = await Promise.all([
        Product.find(filter).populate('store', 'storeName status owner').sort({ createdAt: -1 })
            .skip((page - 1) * limit).limit(limit).lean(),
        Product.countDocuments(filter)
    ]);
    return { data: products, pagination: { page, limit, total, pages: Math.ceil(total / limit) } };
};

const moderateProduct = async ({ productId, status, adminId, request = {} }) => {
    if (!mongoose.Types.ObjectId.isValid(productId)) throw createError('Invalid product ID');
    if (!['draft', 'active', 'archived'].includes(status)) throw createError('Invalid product status');
    const product = await Product.findById(productId).populate('store', 'status');
    if (!product) throw createError('Product not found', 404);
    if (status === 'active' && (!product.store || product.store.status !== 'active')) {
        throw createError('A product can only be activated when its vendor store is active', 409);
    }
    const previousStatus = product.status;
    product.status = status;
    await product.save();
    await AdminActivity.create({
        actor: adminId,
        action: `product.${status}`,
        targetType: 'product',
        targetId: String(product._id),
        details: { previousStatus, name: product.name },
        ipAddress: request.ip || null,
        userAgent: request.userAgent || null
    });
    return product;
};

const listVendors = async (query = {}) => {
    const page = parsePage(query.page, 1, 100000);
    const limit = parsePage(query.limit, 20, 100);
    const filter = {};
    if (query.status && ['pending', 'active', 'suspended', 'rejected'].includes(query.status)) filter.status = query.status;
    if (query.search) {
        const search = new RegExp(escapeRegex(String(query.search).trim().slice(0, 100)), 'i');
        filter.$or = [{ storeName: search }, { description: search }];
    }
    const [data, total] = await Promise.all([
        VendorStore.find(filter).populate('owner', 'firstName lastName email accountStatus')
            .sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
        VendorStore.countDocuments(filter)
    ]);
    return { data, pagination: { page, limit, total, pages: Math.ceil(total / limit) } };
};

const listOrders = async (query = {}) => {
    const page = parsePage(query.page, 1, 100000);
    const limit = parsePage(query.limit, 20, 100);
    const builder = db('orders').select('*').orderBy('created_at', 'desc');
    if (query.status) builder.where({ status: String(query.status).slice(0, 30) });
    if (query.search) {
        const search = String(query.search).trim().slice(0, 100);
        if (/^\d+$/.test(search)) builder.where('id', Number(search));
        else builder.where('reference', 'ilike', `%${search.replace(/[%_\\]/g, '\\$&')}%`);
    }
    const countBuilder = db('orders').count('* as count');
    if (query.status) countBuilder.where({ status: String(query.status).slice(0, 30) });
    if (query.search) {
        const search = String(query.search).trim().slice(0, 100);
        if (/^\d+$/.test(search)) countBuilder.where('id', Number(search));
        else countBuilder.where('reference', 'ilike', `%${search.replace(/[%_\\]/g, '\\$&')}%`);
    }
    const [orders, countRow] = await Promise.all([
        builder.limit(limit).offset((page - 1) * limit),
        countBuilder.first()
    ]);
    const ids = orders.map(order => order.id);
    const subOrders = ids.length ? await db('sub_orders').whereIn('order_id', ids).orderBy('created_at', 'asc') : [];
    const grouped = new Map();
    for (const subOrder of subOrders) {
        const items = await db('order_items').where({ sub_order_id: subOrder.id });
        if (!grouped.has(String(subOrder.order_id))) grouped.set(String(subOrder.order_id), []);
        grouped.get(String(subOrder.order_id)).push({ ...subOrder, items });
    }
    const buyerIds = [...new Set(orders.map(order => String(order.buyer_id)))];
    const buyers = await User.find({ _id: { $in: buyerIds.filter(mongoose.Types.ObjectId.isValid) } })
        .select('firstName lastName email').lean();
    const buyerMap = new Map(buyers.map(buyer => [String(buyer._id), buyer]));
    return {
        data: orders.map(order => ({
            ...order,
            buyer: buyerMap.get(String(order.buyer_id)) || null,
            subOrders: grouped.get(String(order.id)) || []
        })),
        pagination: { page, limit, total: Number(countRow?.count || 0), pages: Math.ceil(Number(countRow?.count || 0) / limit) }
    };
};

const listPayouts = async (query = {}) => {
    const page = parsePage(query.page, 1, 100000);
    const limit = parsePage(query.limit, 20, 100);
    const builder = db('payout_requests').select('*').orderBy('created_at', 'desc');
    const countBuilder = db('payout_requests').count('* as count');
    if (query.status && ['pending', 'processing', 'paid', 'failed', 'reversed'].includes(query.status)) {
        builder.where({ status: query.status });
        countBuilder.where({ status: query.status });
    }
    const [data, countRow] = await Promise.all([
        builder.limit(limit).offset((page - 1) * limit), countBuilder.first()
    ]);
    const userIds = [...new Set(data.map(item => String(item.user_id)))];
    const users = await User.find({ _id: { $in: userIds.filter(mongoose.Types.ObjectId.isValid) } })
        .select('firstName lastName email').lean();
    const userMap = new Map(users.map(user => [String(user._id), user]));
    return {
        data: data.map(item => ({ ...item, vendor: userMap.get(String(item.user_id)) || null })),
        pagination: { page, limit, total: Number(countRow?.count || 0), pages: Math.ceil(Number(countRow?.count || 0) / limit) }
    };
};



const categorySlug = (value) => String(value).trim().toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 80);

const listCategories = async () => {
    const [categories, counts] = await Promise.all([
        Category.find().sort({ name: 1 }).lean(),
        Product.aggregate([{ $group: { _id: '$category', productCount: { $sum: 1 } } }])
    ]);
    const countMap = new Map(counts.map(item => [String(item._id), item.productCount]));
    const managedSlugs = new Set(categories.map(item => item.slug));
    const managed = categories.map(item => ({
        ...item, managed: true, productCount: countMap.get(item.slug) || 0
    }));
    const legacy = counts.filter(item => !managedSlugs.has(String(item._id))).map(item => ({
        _id: null,
        name: String(item._id),
        slug: String(item._id),
        description: '',
        managed: false,
        productCount: item.productCount
    }));
    return { data: [...managed, ...legacy].sort((a, b) => a.name.localeCompare(b.name)) };
};

const createCategory = async ({ name, description = '', adminId, request = {} }) => {
    if (typeof name !== 'string' || name.trim().length < 2 || name.trim().length > 60) {
        throw createError('Category name must be between 2 and 60 characters');
    }
    if (typeof description !== 'string' || description.length > 250) {
        throw createError('Category description must not exceed 250 characters');
    }
    const slug = categorySlug(name);
    if (!slug) throw createError('Category name must contain letters or numbers');
    if (await Category.exists({ slug })) throw createError('A category with this name already exists', 409);
    const category = await Category.create({ name: name.trim(), slug, description: description.trim() });
    await AdminActivity.create({
        actor: adminId, action: 'category.created', targetType: 'category',
        targetId: String(category._id), details: { name: category.name, slug },
        ipAddress: request.ip || null, userAgent: request.userAgent || null
    });
    return category;
};

const updateCategory = async ({ categoryId, name, description, adminId, request = {} }) => {
    if (!mongoose.Types.ObjectId.isValid(categoryId)) throw createError('Invalid category ID');
    const category = await Category.findById(categoryId);
    if (!category) throw createError('Category not found', 404);
    const previous = { name: category.name, slug: category.slug };
    if (name !== undefined) {
        if (typeof name !== 'string' || name.trim().length < 2 || name.trim().length > 60) {
            throw createError('Category name must be between 2 and 60 characters');
        }
        const nextSlug = categorySlug(name);
        if (!nextSlug) throw createError('Category name must contain letters or numbers');
        if (nextSlug !== category.slug) {
            if (await Category.exists({ slug: nextSlug, _id: { $ne: category._id } }) ||
                await Product.exists({ category: nextSlug })) {
                throw createError('Another category or product group already uses this name', 409);
            }
            await Product.updateMany({ category: category.slug }, { $set: { category: nextSlug } });
            category.slug = nextSlug;
        }
        category.name = name.trim();
    }
    if (description !== undefined) {
        if (typeof description !== 'string' || description.length > 250) {
            throw createError('Category description must not exceed 250 characters');
        }
        category.description = description.trim();
    }
    await category.save();
    await AdminActivity.create({
        actor: adminId, action: 'category.updated', targetType: 'category',
        targetId: String(category._id),
        details: { previous, name: category.name, slug: category.slug },
        ipAddress: request.ip || null, userAgent: request.userAgent || null
    });
    return category;
};

const deleteCategory = async ({ categoryId, adminId, request = {} }) => {
    if (!mongoose.Types.ObjectId.isValid(categoryId)) throw createError('Invalid category ID');
    const category = await Category.findById(categoryId);
    if (!category) throw createError('Category not found', 404);
    const productCount = await Product.countDocuments({ category: category.slug });
    if (productCount > 0) {
        throw createError('This category still contains products. Move or archive those products before deleting it.', 409);
    }
    await Category.deleteOne({ _id: category._id });
    await AdminActivity.create({
        actor: adminId, action: 'category.deleted', targetType: 'category',
        targetId: String(category._id), details: { name: category.name, slug: category.slug },
        ipAddress: request.ip || null, userAgent: request.userAgent || null
    });
    return { id: category._id, name: category.name };
};

const listActivity = async (query = {}) => {
    const page = parsePage(query.page, 1, 100000);
    const limit = parsePage(query.limit, 30, 100);
    const filter = {};
    if (query.action) filter.action = String(query.action).trim().slice(0, 100);
    if (query.targetType && ['user', 'product', 'vendor', 'category', 'dispute'].includes(query.targetType)) {
        filter.targetType = query.targetType;
    }
    const [data, total] = await Promise.all([
        AdminActivity.find(filter)
            .populate('actor', 'firstName lastName email')
            .sort({ createdAt: -1 })
            .skip((page - 1) * limit)
            .limit(limit)
            .lean(),
        AdminActivity.countDocuments(filter)
    ]);
    return { data, pagination: { page, limit, total, pages: Math.ceil(total / limit) } };
};

module.exports = { getOverview, listUsers, updateUserStatus, listProducts, moderateProduct, listVendors, listOrders, listPayouts, listActivity, listCategories, createCategory, updateCategory, deleteCategory };
