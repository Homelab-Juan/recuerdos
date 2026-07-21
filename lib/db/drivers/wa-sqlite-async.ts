import type { SQLiteDatabase, SQLiteRunResult } from 'expo-sqlite'
import { Column } from 'drizzle-orm/column'
import { is } from 'drizzle-orm/entity'
import { DefaultLogger, NoopLogger, type Logger } from 'drizzle-orm/logger'
import { fillPlaceholders, type Query, sql, SQL } from 'drizzle-orm/sql/sql'
import { BaseSQLiteDatabase } from 'drizzle-orm/sqlite-core/db'
import { SQLiteAsyncDialect } from 'drizzle-orm/sqlite-core/dialect'
import type { SelectedFieldsOrdered } from 'drizzle-orm/sqlite-core/query-builders/select.types'
import {
  SQLitePreparedQuery,
  SQLiteSession,
  type SQLiteTransactionConfig,
  SQLiteTransaction,
} from 'drizzle-orm/sqlite-core/session'
import { Subquery } from 'drizzle-orm/subquery'
import { getTableName, Table } from 'drizzle-orm/table'
import { entityKind } from 'drizzle-orm/entity'
import {
  createTableRelationsHelpers,
  extractTablesRelationalConfig,
  type RelationalSchemaConfig,
  type TablesRelationalConfig,
} from 'drizzle-orm/relations'

function mapResultRow(columns: SelectedFieldsOrdered, row: unknown[], joinsNotNullableMap?: Record<string, boolean>): Record<string, unknown> {
  const nullifyMap: Record<string, string | false> = {}
  const result = columns.reduce(
    (result2: Record<string, unknown>, { path, field }: { path: string[]; field: any }, columnIndex: number) => {
    let decoder: any
    if (is(field, Column)) {
      decoder = field
    } else if (is(field, SQL)) {
      decoder = (field as any).decoder
    } else if (is(field, Subquery)) {
      decoder = (field as any)._.sql.decoder
    } else {
      decoder = (field as any).sql.decoder
    }
      let node: any = result2
      for (const [pathChunkIndex, pathChunk] of path.entries()) {
        if (pathChunkIndex < path.length - 1) {
          if (!(pathChunk in node)) {
            node[pathChunk] = {}
          }
          node = node[pathChunk]
        } else {
          const rawValue = row[columnIndex]
          node[pathChunk] = rawValue === null ? null : decoder.mapFromDriverValue(rawValue)
          if (joinsNotNullableMap && is(field, Column) && path.length === 2) {
            const objectName = path[0]
            if (!(objectName in nullifyMap)) {
              nullifyMap[objectName] = (node[pathChunk] as any) === null ? getTableName(field.table) : false
            } else if (
              typeof nullifyMap[objectName] === 'string' &&
              nullifyMap[objectName] !== getTableName(field.table)
            ) {
              nullifyMap[objectName] = false
            }
          }
        }
      }
      return result2
    },
    {},
  )
  if (joinsNotNullableMap && Object.keys(nullifyMap).length > 0) {
    for (const [objectName, tableName] of Object.entries(nullifyMap)) {
      if (typeof tableName === 'string' && !joinsNotNullableMap[tableName]) {
        result[objectName] = null
      }
    }
  }
  return result
}

class ExpoSQLiteAsyncPreparedQuery<T extends Record<string, unknown>> extends SQLitePreparedQuery<{
  type: 'async'
  run: SQLiteRunResult
  all: T['all']
  get: T['get']
  values: T['values']
  execute: T['execute']
}> {
  static readonly [entityKind] = 'ExpoSQLiteAsyncPreparedQuery'

  private logger: Logger
  private fields: SelectedFieldsOrdered | undefined
  private _isResponseInArrayMode: boolean
  private customResultMapper?: (rows: unknown[][]) => unknown
  protected joinsNotNullableMap?: Record<string, boolean>

  constructor(
    private client: SQLiteDatabase,
    query: Query,
    logger: Logger,
    fields: SelectedFieldsOrdered | undefined,
    executeMethod: 'run' | 'all' | 'get',
    isResponseInArrayMode: boolean,
    customResultMapper?: (rows: unknown[][]) => unknown,
  ) {
    super('async', executeMethod, query)
    this.logger = logger
    this.fields = fields
    this._isResponseInArrayMode = isResponseInArrayMode
    this.customResultMapper = customResultMapper
  }

  async run(placeholderValues?: Record<string, unknown>): Promise<SQLiteRunResult> {
    const params = fillPlaceholders(this.query.params, placeholderValues ?? {})
    this.logger.logQuery(this.query.sql, params)
    const result = await this.client.runAsync(this.query.sql, params as any[])
    return { lastInsertRowId: result.lastInsertRowId, changes: result.changes }
  }

  async all(placeholderValues?: Record<string, unknown>): Promise<T['all']> {
    const { fields, joinsNotNullableMap, query, logger, customResultMapper, client } = this
    if (!fields && !customResultMapper) {
      const params = fillPlaceholders(query.params, placeholderValues ?? {})
      logger.logQuery(query.sql, params)
      return (await client.getAllAsync(query.sql, params as any[])) as T['all']
    }
    const rows = (await this.values(placeholderValues)) as unknown[][]
    if (customResultMapper) {
      return customResultMapper(rows) as T['all']
    }
    return rows.map((row) => mapResultRow(fields!, row, joinsNotNullableMap)) as T['all']
  }

  async get(placeholderValues?: Record<string, unknown>): Promise<T['get']> {
    const { fields, joinsNotNullableMap, customResultMapper, query, logger, client } = this
    const params = fillPlaceholders(query.params, placeholderValues ?? {})
    logger.logQuery(query.sql, params)
    if (!fields && !customResultMapper) {
      return (await client.getFirstAsync(query.sql, params as any[])) as T['get']
    }
    const rows = (await this.values(placeholderValues)) as unknown[][]
    const row = rows[0]
    if (!row) return undefined as T['get']
    if (customResultMapper) {
      return customResultMapper(rows) as T['get']
    }
    return mapResultRow(fields!, row, joinsNotNullableMap) as T['get']
  }

  async values(placeholderValues?: Record<string, unknown>): Promise<T['values']> {
    const params = fillPlaceholders(this.query.params, placeholderValues ?? {})
    this.logger.logQuery(this.query.sql, params)
    const stmt = await this.client.prepareAsync(this.query.sql)
    try {
      const result = await stmt.executeForRawResultAsync(params as any[])
      return (await result.getAllAsync()) as T['values']
    } finally {
      await stmt.finalizeAsync()
    }
  }

  isResponseInArrayMode(): boolean {
    return this._isResponseInArrayMode
  }
}

class ExpoSQLiteAsyncSession<
  TFullSchema extends Record<string, unknown>,
  TSchema extends TablesRelationalConfig,
> extends SQLiteSession<'async', SQLiteRunResult, TFullSchema, TSchema> {
  static readonly [entityKind] = 'ExpoSQLiteAsyncSession'

  private logger: Logger

  constructor(
    private client: SQLiteDatabase,
    dialect: SQLiteAsyncDialect,
    private schema: RelationalSchemaConfig<TSchema> | undefined,
    options: { logger?: Logger } = {},
  ) {
    super(dialect)
    this.logger = options.logger ?? new NoopLogger()
  }

  prepareQuery<T extends Omit<Record<string, unknown>, 'run'>>(
    query: Query,
    fields: SelectedFieldsOrdered | undefined,
    executeMethod: 'run' | 'all' | 'get',
    isResponseInArrayMode: boolean,
    customResultMapper?: (rows: unknown[][]) => unknown,
  ): ExpoSQLiteAsyncPreparedQuery<T> {
    return new ExpoSQLiteAsyncPreparedQuery(
      this.client,
      query,
      this.logger,
      fields,
      executeMethod,
      isResponseInArrayMode,
      customResultMapper,
    )
  }

  async transaction<T>(
    transaction: (tx: ExpoSQLiteAsyncTransaction<TFullSchema, TSchema>) => Promise<T>,
    config: SQLiteTransactionConfig = {},
  ): Promise<T> {
    const tx = new ExpoSQLiteAsyncTransaction('async', (this as any).dialect, this, this.schema)
    await this.run(sql.raw(`begin${config?.behavior ? ' ' + config.behavior : ''}`))
    try {
      const result = await transaction(tx)
      await this.run(sql`commit`)
      return result
    } catch (err) {
      await this.run(sql`rollback`)
      throw err
    }
  }
}

class ExpoSQLiteAsyncTransaction<
  TFullSchema extends Record<string, unknown>,
  TSchema extends TablesRelationalConfig,
> extends SQLiteTransaction<'async', SQLiteRunResult, TFullSchema, TSchema> {
  static readonly [entityKind] = 'ExpoSQLiteAsyncTransaction'

  async transaction<T>(
    transaction: (tx: ExpoSQLiteAsyncTransaction<TFullSchema, TSchema>) => Promise<T>,
  ): Promise<T> {
    const savepointName = `sp${this.nestedIndex}`
    const s: any = this
    const tx = new ExpoSQLiteAsyncTransaction(
      'async',
      s.dialect,
      s.session,
      this.schema,
      this.nestedIndex + 1,
    )
    await s.session.run(sql.raw(`savepoint ${savepointName}`))
    try {
      const result = await transaction(tx as ExpoSQLiteAsyncTransaction<TFullSchema, TSchema>)
      await s.session.run(sql.raw(`release savepoint ${savepointName}`))
      return result
    } catch (err) {
      await s.session.run(sql.raw(`rollback to savepoint ${savepointName}`))
      throw err
    }
  }
}

class ExpoSQLiteAsyncDatabase extends BaseSQLiteDatabase<
  'async',
  SQLiteRunResult,
  Record<string, unknown>,
  TablesRelationalConfig
> {
  static readonly [entityKind] = 'ExpoSQLiteAsyncDatabase'
}

export function drizzle(
  client: SQLiteDatabase,
  config: { schema?: Record<string, unknown>; logger?: boolean | Logger } = {},
): ExpoSQLiteAsyncDatabase {
  const dialect = new SQLiteAsyncDialect({ casing: (config as any).casing })
  let logger: Logger
  if (config.logger === true) {
    logger = new DefaultLogger()
  } else if (config.logger !== false) {
    logger = config.logger as Logger
  } else {
    logger = new NoopLogger()
  }

  let schema: RelationalSchemaConfig<TablesRelationalConfig> | undefined
  if (config.schema) {
    const tablesConfig = extractTablesRelationalConfig(
      config.schema as any,
      createTableRelationsHelpers,
    )
    schema = {
      fullSchema: config.schema as any,
      schema: tablesConfig.tables,
      tableNamesMap: tablesConfig.tableNamesMap,
    }
  }

  const session = new ExpoSQLiteAsyncSession(client, dialect, schema, { logger })
  const db = new ExpoSQLiteAsyncDatabase('async', dialect, session, schema)
  ;(db as any).$client = client
  return db
}
