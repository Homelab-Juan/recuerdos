import { describe, expect, it } from 'vitest';
import {
  resolveStore,
  resolveCategory,
  resolveReceiptExtraction,
  type StoreCandidate,
  type CategoryCandidate,
} from './receiptResolver';

const mockStores: StoreCandidate[] = [
  { id: 'store1' as any, name: 'Mercadona' },
  { id: 'store2' as any, name: 'Carrefour' },
  { id: 'store3' as any, name: 'Decathlon' },
  { id: 'store4' as any, name: 'Aldi' },
  { id: 'store5' as any, name: 'Mercadona Express' },
];

const mockCategories: CategoryCandidate[] = [
  { id: 'cat1' as any, name: 'Supermercado' },
  { id: 'cat2' as any, name: 'Restaurante' },
  { id: 'cat3' as any, name: 'Transporte' },
  { id: 'cat4' as any, name: 'Ropa y Calzado' },
  { id: 'cat5' as any, name: 'Ocio' },
];

describe('resolveStore', () => {
  it('returns exact match with score 1 after normalization', () => {
    const result = resolveStore('Mercadona', mockStores);
    expect(result.storeId).toBe('store1' as any);
    expect(result.score).toBe(1);
    expect(result.matchedStoreName).toBe('Mercadona');
    expect(result.suggestedStoreName).toBe('Mercadona');
  });

  it('matches case-insensitively', () => {
    const result = resolveStore('mercadona', mockStores);
    expect(result.storeId).toBe('store1' as any);
    expect(result.score).toBe(1);
  });

  it('strips legal suffixes (S.A., S.L., etc.)', () => {
    const result = resolveStore('MERCADONA S.A.', mockStores);
    expect(result.storeId).toBe('store1' as any);
    expect(result.score).toBeGreaterThanOrEqual(0.6);
  });

  it('strips "Supermercados" prefix', () => {
    const stores: StoreCandidate[] = [
      { id: 'store-x' as any, name: 'Mercadona' },
    ];
    const result = resolveStore('Supermercados Mercadona', stores);
    expect(result.storeId).toBe('store-x' as any);
    expect(result.score).toBeGreaterThanOrEqual(0.6);
  });

  it('handles diacritics ("Mercadoná" vs "Mercadona")', () => {
    const result = resolveStore('Mercadoná', mockStores);
    expect(result.storeId).toBe('store1' as any);
    expect(result.score).toBe(1);
  });

  it('returns null for low-similarity unrelated name', () => {
    const result = resolveStore('Zapatería Pepe', mockStores);
    expect(result.storeId).toBeNull();
    expect(result.suggestedStoreName).toBe('Zapatería Pepe');
    expect(result.matchedStoreName).toBeNull();
  });

  it('returns null for empty input', () => {
    const result = resolveStore('', mockStores);
    expect(result.storeId).toBeNull();
    expect(result.suggestedStoreName).toBeNull();
    expect(result.matchedStoreName).toBeNull();
    expect(result.score).toBe(0);
  });

  it('returns null for undefined input', () => {
    const result = resolveStore(undefined, mockStores);
    expect(result.storeId).toBeNull();
    expect(result.suggestedStoreName).toBeNull();
    expect(result.score).toBe(0);
  });

  it('returns null for whitespace-only input', () => {
    const result = resolveStore('   ', mockStores);
    expect(result.storeId).toBeNull();
    expect(result.suggestedStoreName).toBeNull();
    expect(result.score).toBe(0);
  });

  it('handles empty store list without crashing', () => {
    const result = resolveStore('Mercadona', []);
    expect(result.storeId).toBeNull();
    expect(result.suggestedStoreName).toBe('Mercadona');
    expect(result.score).toBe(0);
  });

  it('matches with substring bonus ("Mercadona" vs "Mercadona Express")', () => {
    const result = resolveStore('Mercadona', mockStores);
    const expressResult = resolveStore('Mercadona Express', mockStores);
    expect(result.storeId).toBe('store1' as any);
    expect(result.score).toBe(1);
    expect(expressResult.storeId).toBe('store5' as any);
    expect(expressResult.score).toBeGreaterThanOrEqual(0.6);
  });

  it('chooses the best match among candidates', () => {
    const stores: StoreCandidate[] = [
      { id: 'a' as any, name: 'Mercadona' },
      { id: 'b' as any, name: 'Mercadona Central' },
    ];
    const result = resolveStore('Mercadona', stores);
    expect(result.storeId).toBe('a' as any);
    expect(result.score).toBe(1);
  });

  it('returns null when score is below threshold', () => {
    const stores: StoreCandidate[] = [
      { id: 'far' as any, name: 'Fnac' },
    ];
    const result = resolveStore('Mercadona', stores);
    expect(result.storeId).toBeNull();
    expect(result.suggestedStoreName).toBe('Mercadona');
  });
});

describe('resolveCategory', () => {
  it('returns exact match with score 1 after normalization', () => {
    const result = resolveCategory('Supermercado', mockCategories);
    expect(result.categoryId).toBe('cat1' as any);
    expect(result.score).toBe(1);
    expect(result.matchedCategoryName).toBe('Supermercado');
    expect(result.suggestedCategoryName).toBe('Supermercado');
  });

  it('matches case-insensitively', () => {
    const result = resolveCategory('supermercado', mockCategories);
    expect(result.categoryId).toBe('cat1' as any);
    expect(result.score).toBe(1);
  });

  it('handles diacritics ("Supermercadó" vs "Supermercado")', () => {
    const result = resolveCategory('Supermercadó', mockCategories);
    expect(result.categoryId).toBe('cat1' as any);
    expect(result.score).toBe(1);
  });

  it('returns null for low-similarity unrelated name', () => {
    const result = resolveCategory('Electricidad', mockCategories);
    expect(result.categoryId).toBeNull();
    expect(result.suggestedCategoryName).toBe('Electricidad');
    expect(result.matchedCategoryName).toBeNull();
  });

  it('returns null for empty input', () => {
    const result = resolveCategory('', mockCategories);
    expect(result.categoryId).toBeNull();
    expect(result.suggestedCategoryName).toBeNull();
    expect(result.score).toBe(0);
  });

  it('returns null for undefined input', () => {
    const result = resolveCategory(undefined, mockCategories);
    expect(result.categoryId).toBeNull();
    expect(result.suggestedCategoryName).toBeNull();
    expect(result.score).toBe(0);
  });

  it('returns null for whitespace-only input', () => {
    const result = resolveCategory('   ', mockCategories);
    expect(result.categoryId).toBeNull();
    expect(result.suggestedCategoryName).toBeNull();
    expect(result.score).toBe(0);
  });

  it('handles empty category list without crashing', () => {
    const result = resolveCategory('Supermercado', []);
    expect(result.categoryId).toBeNull();
    expect(result.suggestedCategoryName).toBe('Supermercado');
    expect(result.score).toBe(0);
  });

  it('chooses the best match among candidates', () => {
    const categories: CategoryCandidate[] = [
      { id: 'a' as any, name: 'Supermercado' },
      { id: 'b' as any, name: 'Supermercado Online' },
    ];
    const result = resolveCategory('Supermercado', categories);
    expect(result.categoryId).toBe('a' as any);
    expect(result.score).toBe(1);
  });

  it('returns null when score is below threshold', () => {
    const categories: CategoryCandidate[] = [
      { id: 'far' as any, name: 'Ropa' },
    ];
    const result = resolveCategory('Supermercado', categories);
    expect(result.categoryId).toBeNull();
    expect(result.suggestedCategoryName).toBe('Supermercado');
  });
});

describe('resolveReceiptExtraction', () => {
  it('resolves both store and category from an extraction', () => {
    const result = resolveReceiptExtraction(
      { merchantName: 'Mercadona', suggestedCategory: 'Supermercado', amount: 23.50 },
      mockStores,
      mockCategories,
    );
    expect(result.store.storeId).toBe('store1' as any);
    expect(result.store.score).toBe(1);
    expect(result.category.categoryId).toBe('cat1' as any);
    expect(result.category.score).toBe(1);
  });

  it('resolves with partial match (store found, category not)', () => {
    const result = resolveReceiptExtraction(
      { merchantName: 'Carrefour', suggestedCategory: 'Jardineria', amount: 45.00 },
      mockStores,
      mockCategories,
    );
    expect(result.store.storeId).toBe('store2' as any);
    expect(result.store.score).toBe(1);
    expect(result.category.categoryId).toBeNull();
    expect(result.category.suggestedCategoryName).toBe('Jardineria');
  });

  it('resolves with no match for either', () => {
    const result = resolveReceiptExtraction(
      { merchantName: 'Tienda Inventada', suggestedCategory: 'Categoria Inventada', amount: 10.00 },
      mockStores,
      mockCategories,
    );
    expect(result.store.storeId).toBeNull();
    expect(result.store.suggestedStoreName).toBe('Tienda Inventada');
    expect(result.category.categoryId).toBeNull();
    expect(result.category.suggestedCategoryName).toBe('Categoria Inventada');
  });

  it('handles extraction with no merchant or category', () => {
    const result = resolveReceiptExtraction(
      { amount: 15.00 },
      mockStores,
      mockCategories,
    );
    expect(result.store.storeId).toBeNull();
    expect(result.store.suggestedStoreName).toBeNull();
    expect(result.category.categoryId).toBeNull();
    expect(result.category.suggestedCategoryName).toBeNull();
  });

  it('amount and other fields flow through unchanged (no-op for non-id fields)', () => {
    const extraction = {
      merchantName: 'Mercadona',
      suggestedCategory: 'Supermercado',
      amount: 23.50,
      currency: 'EUR' as const,
      date: '2026-07-27',
      time: '14:30',
      transactionType: 'expense' as const,
    };
    const result = resolveReceiptExtraction(extraction, mockStores, mockCategories);
    expect(result.store.storeId).toBe('store1' as any);
    expect(result.category.categoryId).toBe('cat1' as any);
  });
});

describe('normalization edge cases', () => {
  it('strips multiple legal suffixes ("Mercadona S.A. S.L. Corp")', () => {
    const stores: StoreCandidate[] = [
      { id: 'ms' as any, name: 'Mercadona' },
    ];
    const result = resolveStore('Mercadona S.A. S.L. Corp', stores);
    expect(result.storeId).toBe('ms' as any);
  });

  it('preserves category names that contain prefix words ("Supermercado" as category)', () => {
    const categories: CategoryCandidate[] = [
      { id: 'c' as any, name: 'Supermercado' },
    ];
    const result = resolveCategory('Supermercado', categories);
    expect(result.categoryId).toBe('c' as any);
    expect(result.score).toBe(1);
  });

  it('collapses multiple spaces', () => {
    const stores: StoreCandidate[] = [
      { id: 'ms' as any, name: 'Mercadona' },
    ];
    const result = resolveStore('Mercadona   Express', stores);
    expect(result.storeId).toBe('ms' as any);
    expect(result.suggestedStoreName).toBe('Mercadona   Express');
  });
});
