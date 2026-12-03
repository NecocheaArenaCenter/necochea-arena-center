import { createClient as createLibsqlClient, type Client as LibsqlClient } from "@libsql/client/web";
import {
  DatabaseSync,
  type SQLInputValue,
  type SQLOutputValue,
} from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type {
  InArgs,
  InStatement,
  TransactionMode,
  Value,
} from "@libsql/client/web";
export type { InArgs, InStatement } from "@libsql/client/web";

export type DatabaseValue = Value | Uint8Array;
export type DatabaseRow = Record<string, DatabaseValue>;
export type DatabaseResult = { rows: DatabaseRow[] };
type DatabaseStatement = string | { sql: string; args?: InArgs };

export interface DatabaseTransaction {
  execute(statement: DatabaseStatement, args?: InArgs): Promise<DatabaseResult>;
  commit(): Promise<void>;
  rollback(): Promise<void>;
  close(): void;
  readonly closed: boolean;
}

export interface DatabaseClient {
  execute(statement: DatabaseStatement, args?: InArgs): Promise<DatabaseResult>;
  batch(
    statements: Array<InStatement | [string, InArgs?]>,
    mode?: TransactionMode
  ): Promise<DatabaseResult[]>;
  transaction(mode?: TransactionMode): Promise<DatabaseTransaction>;
  close(): void;
}

function statementParts(statement: DatabaseStatement, args?: InArgs) {
  if (typeof statement === "string") {
    return { sql: statement, args };
  }
  return { sql: statement.sql, args: args ?? statement.args };
}

function sqliteArguments(args?: InArgs): SQLInputValue[] | Record<string, SQLInputValue> {
  const normalize = (value: string | number | bigint | boolean | Uint8Array | ArrayBuffer | Date | null) => {
    if (value instanceof Date) return value.toISOString();
    if (typeof value === "boolean") return Number(value);
    if (value instanceof ArrayBuffer) return new Uint8Array(value);
    return value;
  };

  if (!args) return [];
  if (Array.isArray(args)) return args.map(normalize);
  return Object.fromEntries(
    Object.entries(args).map(([key, value]) => [key, normalize(value)])
  );
}

function databaseResult(
  rows: Record<string, SQLOutputValue>[]
): DatabaseResult {
  return {
    rows: rows.map((row) => Object.fromEntries(Object.entries(row))),
  };
}

function executeLocal(database: DatabaseSync, statement: DatabaseStatement, args?: InArgs) {
  const parts = statementParts(statement, args);
  const prepared = database.prepare(parts.sql);
  const values = sqliteArguments(parts.args);
  const rows = prepared.columns().length > 0
    ? Array.isArray(values)
      ? prepared.all(...values)
      : prepared.all(values)
    : [];
  if (prepared.columns().length === 0) {
    if (Array.isArray(values)) prepared.run(...values);
    else prepared.run(values);
  }
  return databaseResult(rows);
}

function openLocalDatabase(databasePath: string) {
  mkdirSync(dirname(databasePath), { recursive: true });
  const database = new DatabaseSync(databasePath);
  database.exec("PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL;");
  return { databasePath, database };
}

class LocalTransaction implements DatabaseTransaction {
  private readonly database: DatabaseSync;
  private active = true;

  constructor(databasePath: string) {
    this.database = new DatabaseSync(databasePath);
    this.database.exec("PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000; BEGIN IMMEDIATE;");
  }

  async execute(statement: DatabaseStatement, args?: InArgs) {
    if (!this.active) throw new Error("The SQLite transaction is already closed.");
    return executeLocal(this.database, statement, args);
  }

  async commit() {
    if (!this.active) throw new Error("The SQLite transaction is already closed.");
    this.database.exec("COMMIT");
    this.active = false;
  }

  async rollback() {
    if (!this.active) return;
    this.database.exec("ROLLBACK");
    this.active = false;
  }

  close() {
    if (this.active) this.database.exec("ROLLBACK");
    this.active = false;
    this.database.close();
  }

  get closed() {
    return !this.active;
  }
}

class LocalDatabaseClient implements DatabaseClient {
  private readonly database: DatabaseSync;
  private readonly databasePath: string;
  private closed = false;

  constructor(databasePath: string) {
    const opened = openLocalDatabase(databasePath);
    this.databasePath = opened.databasePath;
    this.database = opened.database;
  }

  async execute(statement: DatabaseStatement, args?: InArgs) {
    return executeLocal(this.database, statement, args);
  }

  async batch(statements: Array<InStatement | [string, InArgs?]>) {
    const transaction = await this.transaction();
    const results: DatabaseResult[] = [];
    try {
      for (const statement of statements) {
        if (Array.isArray(statement)) {
          results.push(await transaction.execute(statement[0], statement[1]));
        } else {
          results.push(await transaction.execute(statement));
        }
      }
      await transaction.commit();
      return results;
    } catch (error) {
      if (!transaction.closed) await transaction.rollback();
      throw error;
    } finally {
      transaction.close();
    }
  }

  async transaction() {
    return new LocalTransaction(this.databasePath);
  }

  close() {
    if (this.closed) return;
    this.database.close();
    this.closed = true;
  }
}

function mapRemoteResult(result: { rows: Array<Record<string, Value>> }): DatabaseResult {
  return {
    rows: result.rows.map((row) => Object.fromEntries(Object.entries(row))),
  };
}

function wrapRemoteTransaction(transaction: Awaited<ReturnType<LibsqlClient["transaction"]>>): DatabaseTransaction {
  return {
    async execute(statement, args) {
      const parts = statementParts(statement, args);
      return mapRemoteResult(await transaction.execute({ sql: parts.sql, args: parts.args }));
    },
    async commit() {
      await transaction.commit();
    },
    async rollback() {
      await transaction.rollback();
    },
    close() {
      transaction.close();
    },
    get closed() {
      return transaction.closed;
    },
  };
}

class RemoteDatabaseClient implements DatabaseClient {
  constructor(private readonly client: LibsqlClient) {}

  async execute(statement: DatabaseStatement, args?: InArgs) {
    const parts = statementParts(statement, args);
    return mapRemoteResult(await this.client.execute(parts.sql, parts.args));
  }

  async batch(statements: Array<InStatement | [string, InArgs?]>, mode?: TransactionMode) {
    const results = await this.client.batch(statements, mode);
    return results.map(mapRemoteResult);
  }

  async transaction(mode?: TransactionMode) {
    return wrapRemoteTransaction(await this.client.transaction(mode));
  }

  close() {
    this.client.close();
  }
}

export function createDatabaseClient(url: string, authToken?: string): DatabaseClient {
  if (url.startsWith("file:")) {
    const databasePath = decodeURIComponent(url.slice("file:".length));
    if (!databasePath) throw new Error("LIBSQL_URL debe incluir la ruta del archivo SQLite.");
    return new LocalDatabaseClient(databasePath);
  }
  if (!authToken) {
    throw new Error("LIBSQL_AUTH_TOKEN es obligatorio para conectarse a una base libSQL remota.");
  }
  return new RemoteDatabaseClient(createLibsqlClient({ url, authToken }));
}
