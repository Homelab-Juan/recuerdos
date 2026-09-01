import { describe, expect, it } from 'vitest'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import migrationConfig from './migrations'

const sqlite = ['/usr/bin/sqlite3', '/home/juanr/Android/Sdk/platform-tools/sqlite3'].find(existsSync)
const sql = (value: string) => value.replaceAll("'", "''")
function run(db: string, statements: string) { return execFileSync(sqlite!, [db], { input: `${statements}\n`, encoding: 'utf8' }).trim() }

describe('SQLite sinking-fund executable runtime', () => {
  it('persists CRUD, archive/delete, values, and database uniqueness across reopen', () => {
    expect(sqlite, 'the executable SQLite harness is required').toBeDefined()
    const dir = mkdtempSync(join(tmpdir(), 'recuerdos-sqlite-'))
    const db = join(dir, 'runtime.db')
    try {
      run(db, migrationConfig.migrations.m0016.replaceAll('--> statement-breakpoint', ';'))
      run(db, `INSERT INTO finance_sinking_funds (id,user_id,name,amount,due_date,cadence,quota_mode,account_id,is_active,created_at,updated_at) VALUES ('f1','u1','Emergency',500,'2026-12-31','annual','fixed','a1',1,10,10); INSERT INTO finance_sinking_fund_funding (id,user_id,sinking_fund_id,month_key,funded_amount,created_at,updated_at) VALUES ('p1','u1','f1','2026-01',40,10,10); UPDATE finance_sinking_funds SET name='Emergency updated', amount=600, is_active=0, updated_at=20 WHERE id='f1';`)
      expect(run(db, "SELECT name || ':' || amount || ':' || is_active FROM finance_sinking_funds WHERE id='f1'; SELECT funded_amount FROM finance_sinking_fund_funding WHERE id='p1';")).toContain('Emergency updated:600.0:0')
      expect(() => run(db, `INSERT INTO finance_sinking_fund_funding (id,user_id,sinking_fund_id,month_key,funded_amount,created_at,updated_at) VALUES ('p2','u1','f1','2026-01',99,30,30);`)).toThrow()
      run(db, "DELETE FROM finance_sinking_fund_funding WHERE id='p1'; DELETE FROM finance_sinking_funds WHERE id='f1';")
      expect(run(db, "SELECT count(*) FROM finance_sinking_funds WHERE id='f1'; SELECT count(*) FROM finance_sinking_fund_funding WHERE id='p1';")).toBe('0\n0')
      run(db, `INSERT INTO finance_sinking_funds (id,user_id,name,amount,due_date,cadence,quota_mode,account_id,is_active,created_at,updated_at) VALUES ('f2','u1','${sql('Persisted')} ',700,'2027-01-01','annual','fixed','a1',1,40,40);`)
      expect(run(db, "SELECT name || ':' || amount FROM finance_sinking_funds WHERE id='f2';")).toBe('Persisted :700.0')
    } finally { rmSync(dir, { recursive: true, force: true }) }
  })
})
