import { describe, expect, it } from 'vitest';

import { AI_READABLE_TABLES, MAX_ROWS, guardReadQuery } from './guard';

const ok = (sql: string) => {
  const result = guardReadQuery(sql);
  if (!result.ok) throw new Error(`expected ok, got ${result.code}: ${result.message}`);
  return result;
};

const refused = (sql: string) => {
  const result = guardReadQuery(sql);
  if (result.ok) throw new Error(`expected refusal, got ok: ${result.sql}`);
  return result;
};

describe('guardReadQuery — accepted reads', () => {
  it('accepts a scoped select and injects a LIMIT', () => {
    const result = ok(`SELECT dayKey, amount FROM finance_transactions WHERE userId = 'u1'`);
    expect(result.limit).toBe(200);
    expect(result.sql).toMatch(/LIMIT 200$/i);
    expect(result.tables).toEqual(['finance_transactions']);
  });

  it('accepts a CTE', () => {
    const result = ok(`
      WITH recent AS (
        SELECT dayKey, amount FROM finance_transactions WHERE userId = 'u1'
      )
      SELECT dayKey, SUM(amount) AS total FROM recent GROUP BY dayKey
    `);
    expect(result.ok).toBe(true);
  });

  it('clamps an oversized LIMIT instead of honouring it', () => {
    const result = ok(`SELECT id FROM health_events WHERE userId = 'u1' LIMIT 100000`);
    expect(result.limit).toBe(MAX_ROWS);
    expect(result.sql).toMatch(new RegExp(`LIMIT ${MAX_ROWS}$`, 'i'));
  });

  it('preserves a smaller caller LIMIT', () => {
    const result = ok(`SELECT id FROM health_events WHERE userId = 'u1' LIMIT 10`);
    expect(result.limit).toBe(10);
  });

  it('joins multiple allowlisted tables', () => {
    const result = ok(`
      SELECT t.name, c.name
      FROM finance_transactions t
      JOIN finance_categories c ON c.id = t.categoryId
      WHERE t.userId = 'u1'
    `);
    expect(result.tables).toEqual(expect.arrayContaining(['finance_transactions', 'finance_categories']));
  });

  it('tolerates a trailing semicolon and whitespace', () => {
    const result = ok(`SELECT id FROM health_events WHERE userId = 'u1';   `);
    expect(result.ok).toBe(true);
  });
});

describe('guardReadQuery — refused writes', () => {
  it.each([
    `INSERT INTO finance_transactions (id) VALUES ('x')`,
    `UPDATE finance_transactions SET amount = 0 WHERE userId = 'u1'`,
    `DELETE FROM finance_transactions WHERE userId = 'u1'`,
    `DROP TABLE finance_transactions`,
    `CREATE TABLE evil (id TEXT)`,
    `ALTER TABLE finance_transactions ADD COLUMN x TEXT`,
    `PRAGMA table_info(finance_transactions)`,
    `ATTACH DATABASE '/tmp/other.db' AS other`,
    `VACUUM`,
  ])('refuses %s', (sql) => {
    const result = refused(sql);
    expect(['not_read_only', 'forbidden_keyword']).toContain(result.code);
  });

  it('refuses a write hidden inside a CTE', () => {
    const result = refused(`WITH x AS (DELETE FROM finance_transactions RETURNING *) SELECT * FROM x`);
    expect(result.code).toBe('forbidden_keyword');
  });

  it('refuses a stacked statement', () => {
    const result = refused(
      `SELECT dayKey FROM finance_transactions WHERE userId = 'u1'; DROP TABLE finance_transactions`,
    );
    expect(result.code).toBe('multiple_statements');
  });

  it('refuses comment-obfuscated SQL', () => {
    expect(refused(`SELECT 1 -- drop everything`).code).toBe('comment');
    expect(refused(`SELECT /* sneaky */ 1`).code).toBe('comment');
  });

  it('refuses a readfile exfiltration attempt', () => {
    const result = refused(`SELECT readfile('/etc/passwd') FROM finance_transactions WHERE userId='u1'`);
    expect(result.code).toBe('forbidden_keyword');
  });
});

describe('guardReadQuery — table allowlist', () => {
  it('refuses a table outside the allowlist', () => {
    const result = refused(`SELECT * FROM sync_queue WHERE userId = 'u1'`);
    expect(result.code).toBe('table_not_allowed');
  });

  it('refuses sqlite internals', () => {
    expect(refused(`SELECT * FROM sqlite_master`).code).toBe('table_not_allowed');
  });

  it('refuses every non-allowlisted schema table it can name', () => {
    // Guard against the allowlist silently drifting to "everything".
    for (const forbidden of ['sync_queue', 'sync_meta', 'sync_logs', 'sync_id_map', 'drizzle_migrations']) {
      const result = refused(`SELECT * FROM ${forbidden} WHERE userId = 'u1'`);
      expect(result.code).toBe('table_not_allowed');
    }
  });

  it('exposes a non-empty allowlist of real tables', () => {
    expect(AI_READABLE_TABLES.length).toBeGreaterThan(20);
    expect(AI_READABLE_TABLES).toContain('finance_transactions');
    expect(AI_READABLE_TABLES).toContain('health_events');
  });
});

describe('guardReadQuery — user scoping', () => {
  it('refuses a user-scoped table with no userId predicate', () => {
    const result = refused(`SELECT dayKey, amount FROM finance_transactions`);
    expect(result.code).toBe('unscoped_query');
  });

  it('refuses a scoped table joined to an unscoped one without a userId filter', () => {
    const result = refused(`SELECT * FROM health_events e JOIN health_trackers t ON t.id = e.trackerId`);
    expect(result.code).toBe('unscoped_query');
  });

  it('accepts a scope that uses a table alias', () => {
    const result = ok(`SELECT t.amount FROM finance_transactions t WHERE t.userId = 'u1'`);
    expect(result.ok).toBe(true);
  });
});

describe('guardReadQuery — literal handling', () => {
  it('is not fooled by data that contains a forbidden word', () => {
    // A category named "update" must not trip the keyword scan.
    const result = ok(
      `SELECT id FROM finance_transactions WHERE userId = 'u1' AND name = 'software update'`,
    );
    expect(result.ok).toBe(true);
  });

  it('is not fooled by a semicolon inside a string literal', () => {
    const result = ok(
      `SELECT id FROM finance_transactions WHERE userId = 'u1' AND name = 'a; b'`,
    );
    expect(result.ok).toBe(true);
  });

  it('is not fooled by a table name inside a string literal', () => {
    const result = ok(
      `SELECT id FROM finance_transactions WHERE userId = 'u1' AND name = 'DROP TABLE x'`,
    );
    expect(result.ok).toBe(true);
  });

  it('rejects an oversized query', () => {
    const result = refused(`SELECT id FROM health_events WHERE userId = 'u1' AND note = '${'x'.repeat(5000)}'`);
    expect(result.code).toBe('too_long');
  });
});
