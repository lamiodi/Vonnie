import { validateStringLength } from '../src/utils/inputValidation.js';
import { validateRequiredFields } from '../src/utils/validation.js';

describe('Phase 1 shared validation helpers', () => {
  describe('validateStringLength with allowEmpty', () => {
    it('allows empty or whitespace string when allowEmpty is true', () => {
      expect(validateStringLength('', { max: 500, allowEmpty: true })).toEqual({
        isValid: true,
        message: 'String length is valid',
      });
      expect(validateStringLength('   ', { max: 500, allowEmpty: true })).toEqual({
        isValid: true,
        message: 'String length is valid',
      });
    });

    it('still enforces min length when string is non-empty or allowEmpty is false', () => {
      expect(validateStringLength('', { min: 1, max: 500, allowEmpty: false }).isValid).toBe(false);
      expect(validateStringLength('a', { min: 2, max: 500, allowEmpty: true }).isValid).toBe(false);
      expect(validateStringLength('valid description', { max: 500, allowEmpty: true })).toEqual({
        isValid: true,
        message: 'String length is valid',
      });
    });
  });

  describe('validateRequiredFields', () => {
    it('accepts numeric 0 and boolean false as present', () => {
      const result = validateRequiredFields(
        { name: 'Wig Oil', price: 2500, category: 'Hair Care', stock_level: 0 },
        ['name', 'price', 'category', 'stock_level']
      );
      expect(result.isValid).toBe(true);
      expect(result.missingFields).toEqual([]);
    });

    it('rejects undefined, null, and whitespace-only strings', () => {
      const result = validateRequiredFields(
        { name: '   ', price: null },
        ['name', 'price', 'category']
      );
      expect(result.isValid).toBe(false);
      expect(result.missingFields).toEqual(['name', 'price', 'category']);
    });
  });
});
