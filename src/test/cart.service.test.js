jest.mock('../models/cart.model', () => ({ findOne: jest.fn(), create: jest.fn() }));
jest.mock('../models/product.model', () => ({ findOne: jest.fn() }));
const Cart = require('../models/cart.model');
const { getCart, addToCart, updateCartItem, removeFromCart, clearCart } = require('../services/cart.service');

describe('cart.service', () => {
  beforeEach(() => jest.clearAllMocks());
  test('rejects invalid product IDs when adding an item', async () => {
    await expect(addToCart('buyer-1', 'bad-id', 1)).rejects.toThrow('Invalid product ID');
    expect(Cart.findOne).not.toHaveBeenCalled();
  });
  test('rejects invalid product IDs when updating an item', async () => {
    await expect(updateCartItem('buyer-1', 'bad-id', 2)).rejects.toThrow('Invalid product ID');
  });
  test('returns 404 when a product is not available', async () => {
    const Product = require('../models/product.model');
    Product.findOne.mockReturnValue({ populate: jest.fn().mockResolvedValue(null) });
    await expect(addToCart('buyer-1', '507f1f77bcf86cd799439011', 1)).rejects.toMatchObject({ message: 'Product is unavailable', statusCode: 404 });
  });
  test('rejects removing an item when no cart exists', async () => {
    Cart.findOne.mockResolvedValue(null);
    await expect(removeFromCart('buyer-1', '507f1f77bcf86cd799439011')).rejects.toMatchObject({ message: 'Cart not found', statusCode: 404 });
  });
  test('clears an existing cart', async () => {
    const cart = { items: [{ product: 'p1', quantity: 2 }], save: jest.fn().mockResolvedValue(true) };
    Cart.findOne.mockResolvedValue(cart);
    const result = await clearCart('buyer-1');
    expect(cart.items).toEqual([]);
    expect(cart.save).toHaveBeenCalled();
    expect(result).toEqual({ message: 'Cart cleared successfully' });
  });
});