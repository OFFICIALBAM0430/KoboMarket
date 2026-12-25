jest.mock('../config/postgres', () => {
  const db = jest.fn();
  db.raw = jest.fn();
  db.fn = { now: jest.fn() };
  return db;

  test('creates a normalized category and records the administrator action', async () => {
    const category = { _id: 'category-1', name: 'Home & Living', slug: 'home-living', description: 'Home goods' };
    Category.exists.mockResolvedValue(false);
    Category.create.mockResolvedValue(category);
    AdminActivity.create.mockResolvedValue({ _id: 'activity-2' });

    const result = await adminService.createCategory({
      name: 'Home & Living', description: 'Home goods', adminId: '507f1f77bcf86cd799439011'
    });

    expect(Category.create).toHaveBeenCalledWith({
      name: 'Home & Living', slug: 'home-living', description: 'Home goods'
    });
    expect(AdminActivity.create).toHaveBeenCalledWith(expect.objectContaining({
      action: 'category.created', targetType: 'category', targetId: 'category-1'
    }));
    expect(result).toBe(category);
  });

  test('renaming a category also updates products using its previous slug', async () => {
    const category = {
      _id: '507f1f77bcf86cd799439014', name: 'Home', slug: 'home', description: '',
      save: jest.fn().mockResolvedValue(true)
    };
    Category.findById.mockResolvedValue(category);
    Category.exists.mockResolvedValue(false);
    Product.exists.mockResolvedValue(false);
    Product.updateMany.mockResolvedValue({ modifiedCount: 3 });
    AdminActivity.create.mockResolvedValue({ _id: 'activity-3' });

    await adminService.updateCategory({
      categoryId: category._id, name: 'Home Decor', adminId: '507f1f77bcf86cd799439011'
    });

    expect(Product.updateMany).toHaveBeenCalledWith(
      { category: 'home' }, { $set: { category: 'home-decor' } }
    );
    expect(category.slug).toBe('home-decor');
    expect(category.save).toHaveBeenCalled();
  });

  test('prevents deleting a category that still contains products', async () => {
    const category = { _id: '507f1f77bcf86cd799439015', name: 'Electronics', slug: 'electronics' };
    Category.findById.mockResolvedValue(category);
    Product.countDocuments.mockResolvedValue(2);

    await expect(adminService.deleteCategory({
      categoryId: category._id, adminId: '507f1f77bcf86cd799439011'
    })).rejects.toMatchObject({ statusCode: 409 });
    expect(Category.deleteOne).not.toHaveBeenCalled();
  });

});
jest.mock('../models/user.model', () => ({
  countDocuments: jest.fn(),
  find: jest.fn(),
  findById: jest.fn(),
  updateOne: jest.fn()
}));
jest.mock('../models/refreshToken.model', () => ({ updateMany: jest.fn() }));
jest.mock('../models/adminActivity.model', () => ({ create: jest.fn(), find: jest.fn(), countDocuments: jest.fn() }));
jest.mock('../models/category.model', () => ({ exists: jest.fn(), create: jest.fn(), find: jest.fn(), findById: jest.fn(), deleteOne: jest.fn() }));
jest.mock('../models/vendorStore.model', () => ({
  countDocuments: jest.fn(),
  find: jest.fn()
}));
jest.mock('../models/product.model', () => ({
  countDocuments: jest.fn(),
  find: jest.fn(),
  findById: jest.fn(),
  aggregate: jest.fn(),
  exists: jest.fn(),
  updateMany: jest.fn()
}));

const User = require('../models/user.model');
const RefreshToken = require('../models/refreshToken.model');
const Product = require('../models/product.model');
const AdminActivity = require('../models/adminActivity.model');
const Category = require('../models/category.model');
const adminService = require('../services/admin.service');

describe('admin.service', () => {
  beforeEach(() => jest.clearAllMocks());

  test('rejects an attempt by an administrator to suspend their own account', async () => {
    await expect(adminService.updateUserStatus({
      userId: '507f1f77bcf86cd799439011',
      adminId: '507f1f77bcf86cd799439011',
      status: 'suspended',
      reason: 'Security review'
    })).rejects.toMatchObject({ statusCode: 409 });
    expect(User.findById).not.toHaveBeenCalled();
  });

  test('does not allow another administrator account to be suspended', async () => {
    User.findById.mockReturnValue({
      select: jest.fn().mockResolvedValue({
        _id: '507f1f77bcf86cd799439012',
        roles: ['admin'],
        accountStatus: 'active'
      })
    });
    await expect(adminService.updateUserStatus({
      userId: '507f1f77bcf86cd799439012',
      adminId: '507f1f77bcf86cd799439011',
      status: 'suspended',
      reason: 'Security review'
    })).rejects.toMatchObject({ statusCode: 403 });
  });

  test('suspending a user revokes refresh tokens and increments token version', async () => {
    const target = {
      _id: '507f1f77bcf86cd799439012',
      roles: ['buyer'],
      accountStatus: 'active',
      save: jest.fn().mockResolvedValue(true)
    };
    User.findById.mockReturnValue({ select: jest.fn().mockResolvedValue(target) });
    RefreshToken.updateMany.mockResolvedValue({ modifiedCount: 2 });
    User.updateOne.mockResolvedValue({ modifiedCount: 1 });
    AdminActivity.create.mockResolvedValue({ _id: 'activity-1' });

    const result = await adminService.updateUserStatus({
      userId: target._id,
      adminId: '507f1f77bcf86cd799439011',
      status: 'suspended',
      reason: 'Policy violation'
    });

    expect(target.accountStatus).toBe('suspended');
    expect(target.save).toHaveBeenCalled();
    expect(RefreshToken.updateMany).toHaveBeenCalledWith(
      { userId: target._id, revokedAt: null },
      { $set: { revokedAt: expect.any(Date) } }
    );
    expect(User.updateOne).toHaveBeenCalledWith(
      { _id: target._id },
      { $inc: { tokenVersion: 1 } }
    );
    expect(result.accountStatus).toBe('suspended');
    expect(AdminActivity.create).toHaveBeenCalledWith(expect.objectContaining({
      action: 'user.suspended', targetType: 'user', targetId: target._id,
      details: { reason: 'Policy violation', previousStatus: 'active', newStatus: 'suspended' }
    }));
  });

  test('prevents activating a product when its vendor store is not active', async () => {
    const product = {
      _id: '507f1f77bcf86cd799439013',
      store: { status: 'pending' },
      save: jest.fn()
    };
    Product.findById.mockReturnValue({
      populate: jest.fn().mockResolvedValue(product)
    });

    await expect(adminService.moderateProduct({
      productId: product._id,
      status: 'active'
    })).rejects.toMatchObject({ statusCode: 409 });
    expect(product.save).not.toHaveBeenCalled();
  });

  test('updates moderation status when the vendor store is active', async () => {
    const product = {
      _id: '507f1f77bcf86cd799439013',
      store: { status: 'active' },
      status: 'draft',
      save: jest.fn().mockResolvedValue(true)
    };
    Product.findById.mockReturnValue({
      populate: jest.fn().mockResolvedValue(product)
    });

    const result = await adminService.moderateProduct({
      productId: product._id,
      status: 'active'
    });

    expect(result.status).toBe('active');
    expect(product.save).toHaveBeenCalled();
  });
});
