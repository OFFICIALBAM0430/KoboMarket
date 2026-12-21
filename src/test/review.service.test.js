jest.mock('../models/review.model', () => ({ findOne: jest.fn(), create: jest.fn(), findOneAndUpdate: jest.fn(), findOneAndDelete: jest.fn(), find: jest.fn(), aggregate: jest.fn() }));
jest.mock('../models/product.model', () => ({ findOne: jest.fn() }));
jest.mock('../config/postgres', () => jest.fn());
const Review = require('../models/review.model');
const { createReview, getProductReviews, updateReview, deleteReview } = require('../services/review.service');

describe('review.service', () => {
  beforeEach(() => jest.clearAllMocks());
  test('rejects invalid product IDs on create', async () => {
    await expect(createReview('u1', 'bad-id', { rating: 5 })).rejects.toThrow('Invalid product ID');
  });
  test('rejects invalid product IDs when listing', async () => {
    await expect(getProductReviews('bad-id')).rejects.toThrow('Invalid product ID');
  });
  test('rejects invalid review IDs on update', async () => {
    await expect(updateReview('u1', 'bad-id', { rating: 4 })).rejects.toThrow('Invalid review ID');
  });
  test('requires at least one allowed update field', async () => {
    await expect(updateReview('u1', '507f1f77bcf86cd799439011', {})).rejects.toThrow('Provide a valid rating or comment to update');
    expect(Review.findOneAndUpdate).not.toHaveBeenCalled();
  });
  test('rejects invalid review IDs on delete', async () => {
    await expect(deleteReview('u1', 'bad-id')).rejects.toThrow('Invalid review ID');
  });
});