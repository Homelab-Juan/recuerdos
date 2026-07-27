import type { ReceiptExtraction } from '../types/receiptExtraction';
import type { Id } from '@/lib/convex/queries';

export interface StoreCandidate {
  id: Id<'finance_stores'>;
  name: string;
}

export interface CategoryCandidate {
  id: Id<'finance_categories'>;
  name: string;
}

export interface StoreResolution {
  storeId: Id<'finance_stores'> | null;
  suggestedStoreName: string | null;
  matchedStoreName: string | null;
  score: number;
}

export interface CategoryResolution {
  categoryId: Id<'finance_categories'> | null;
  suggestedCategoryName: string | null;
  matchedCategoryName: string | null;
  score: number;
}

export interface ReceiptResolution {
  store: StoreResolution;
  category: CategoryResolution;
}

const STORE_MATCH_THRESHOLD = 0.6;
const CATEGORY_MATCH_THRESHOLD = 0.65;

const STORE_SUFFIX_TOKENS = ['sa', 'sl', 'slu', 'sau', 'sas', 'ltd', 'inc', 'corp', 'co', 'sa de cv'];
const STORE_PREFIX_TOKENS = ['supermercados', 'supermercado', 'hipermercado', 'hiper'];

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function normalizeBase(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\./g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeForStore(s: string): string {
  let n = normalizeBase(s);
  for (const tok of [...STORE_SUFFIX_TOKENS, ...STORE_PREFIX_TOKENS]) {
    n = n.replace(new RegExp(`\\b${escapeRegex(tok)}\\b`, 'g'), '');
  }
  return n.replace(/\s+/g, ' ').trim();
}

function normalizeForCategory(s: string): string {
  return normalizeBase(s);
}

function similarity(a: string, b: string): number {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const tokensA = new Set(a.split(' ').filter(Boolean));
  const tokensB = new Set(b.split(' ').filter(Boolean));
  const all = new Set([...tokensA, ...tokensB]);
  let intersection = 0;
  for (const t of tokensA) if (tokensB.has(t)) intersection++;
  const jaccard = all.size ? intersection / all.size : 0;
  const substringBonus = a.includes(b) || b.includes(a) ? 0.15 : 0;
  return Math.min(1, jaccard + substringBonus);
}

export function resolveStore(
  merchantName: string | undefined,
  stores: StoreCandidate[],
): StoreResolution {
  if (!merchantName?.trim()) {
    return { storeId: null, suggestedStoreName: null, matchedStoreName: null, score: 0 };
  }
  const target = normalizeForStore(merchantName);
  let best: { id: Id<'finance_stores'>; name: string; score: number } | null = null;
  for (const s of stores) {
    const score = similarity(target, normalizeForStore(s.name));
    if (!best || score > best.score) best = { id: s.id, name: s.name, score };
  }
  if (best && best.score >= STORE_MATCH_THRESHOLD) {
    return {
      storeId: best.id,
      suggestedStoreName: merchantName,
      matchedStoreName: best.name,
      score: best.score,
    };
  }
  return {
    storeId: null,
    suggestedStoreName: merchantName,
    matchedStoreName: null,
    score: best?.score ?? 0,
  };
}

export function resolveCategory(
  suggestedCategory: string | undefined,
  categories: CategoryCandidate[],
): CategoryResolution {
  if (!suggestedCategory?.trim()) {
    return { categoryId: null, suggestedCategoryName: null, matchedCategoryName: null, score: 0 };
  }
  const target = normalizeForCategory(suggestedCategory);
  let best: { id: Id<'finance_categories'>; name: string; score: number } | null = null;
  for (const c of categories) {
    const score = similarity(target, normalizeForCategory(c.name));
    if (!best || score > best.score) best = { id: c.id, name: c.name, score };
  }
  if (best && best.score >= CATEGORY_MATCH_THRESHOLD) {
    return {
      categoryId: best.id,
      suggestedCategoryName: suggestedCategory,
      matchedCategoryName: best.name,
      score: best.score,
    };
  }
  return {
    categoryId: null,
    suggestedCategoryName: suggestedCategory,
    matchedCategoryName: null,
    score: best?.score ?? 0,
  };
}

export function resolveReceiptExtraction(
  extraction: ReceiptExtraction,
  stores: StoreCandidate[],
  categories: CategoryCandidate[],
): ReceiptResolution {
  const catResult = resolveCategory(extraction.suggestedCategory ?? extraction.merchantName, categories);
  return {
    store: resolveStore(extraction.merchantName, stores),
    category: catResult,
  };
}
