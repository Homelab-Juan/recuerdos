import { describe, expect, it } from 'vitest';
import {
  POC_COLLECTION_ID,
  POC_MUTATION_FN_NAME,
  isValidPrincipal,
  pocCoordinatorName,
  pocDatabaseName,
  pocOutboxDbName,
} from './namespaces';

describe('PoC namespace contract', () => {
  it('keeps stable identifiers pinned', () => {
    // Changing these orphans persisted data; the test fails loudly on purpose.
    expect(POC_COLLECTION_ID).toBe('poc-notes');
    expect(POC_MUTATION_FN_NAME).toBe('createPocNote');
  });

  it('scopes every durable store by principal', () => {
    expect(pocDatabaseName('alice')).toBe('recuerdos-poc-alice.sqlite');
    expect(pocDatabaseName('bob')).toBe('recuerdos-poc-bob.sqlite');
    expect(pocOutboxDbName('alice')).not.toBe(pocOutboxDbName('bob'));
    expect(pocCoordinatorName('alice')).not.toBe(pocCoordinatorName('bob'));
  });

  it('rejects principals that could escape the namespace', () => {
    expect(isValidPrincipal('alice-1')).toBe(true);
    expect(isValidPrincipal('../evil')).toBe(false);
    expect(isValidPrincipal('Alice')).toBe(false);
    expect(isValidPrincipal('')).toBe(false);
  });
});
