jest.mock('../models/vendorStore.model', () => ({ find: jest.fn(), findOneAndUpdate: jest.fn() }));
const VendorStore = require('../models/vendorStore.model');
const { getPendingStores, approveVendorStore, rejectVendorStore, suspendVendorStore } = require('../services/adminVendor.service');

describe('adminVendor.service', () => {
  beforeEach(() => jest.clearAllMocks());
  test('lists pending stores with owner details in oldest-first order', async () => {
    const query = { populate: jest.fn().mockReturnThis(), sort: jest.fn().mockResolvedValue([{ _id: 's1' }]) };
    VendorStore.find.mockReturnValue(query);
    const result = await getPendingStores();
    expect(VendorStore.find).toHaveBeenCalledWith({ status: 'pending' });
    expect(query.populate).toHaveBeenCalledWith('owner', 'firstName lastName email');
    expect(query.sort).toHaveBeenCalledWith({ createdAt: 1 });
    expect(result).toHaveLength(1);
  });
  test.each([
    ['approve', () => approveVendorStore('s1'), { _id: 's1', status: 'pending' }],
    ['reject', () => rejectVendorStore('s1', 'Incomplete documents'), { _id: 's1', status: 'pending' }],
    ['suspend', () => suspendVendorStore('s1', 'Policy violation'), { _id: 's1', status: 'active' }]
  ])('%s returns 404 when no eligible store exists', async (_name, action, filter) => {
    const query = { populate: jest.fn().mockResolvedValue(null) };
    VendorStore.findOneAndUpdate.mockReturnValue(query);
    await expect(action()).rejects.toMatchObject({ statusCode: 404 });
    expect(VendorStore.findOneAndUpdate).toHaveBeenCalledWith(filter, expect.any(Object), { new: true, runValidators: true });
  });
});