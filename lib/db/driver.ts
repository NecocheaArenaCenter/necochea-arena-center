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
export type DatabaseResult = {
  rows: DatabaseRow[];
  /** Rows touched by the statement (INSERT/UPDATE/DELETE). Always 0 for SELECT. */
  rowsAffected: number;
  /** Rowid of the last inserted row, when the driver reports it. */
  lastInsertRowid?: number;
};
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
  rows: Record<string, SQLOutputValue>[],
  rowsAffected = 0
): DatabaseResult {
  return {
    rows: rows.map((row) => Object.fromEntries(Object.entries(row))),
    rowsAffected,
  };
}

function executeLocal(
  database: DatabaseSync,
  statement: DatabaseStatement,
  args?: InArgs
): DatabaseResult {
  const parts = statementParts(statement, args);
  const prepared = database.prepare(parts.sql);
  const values = sqliteArguments(parts.args);

  if (prepared.columns().length > 0) {
    const rows = Array.isArray(values)
      ? prepared.all(...values)
      : prepared.all(values);
    return databaseResult(rows, 0);
  }

  const info = Array.isArray(values)
    ? prepared.run(...values)
    : prepared.run(values);
  return {
    rows: [],
    rowsAffected: Number(info.changes),
    lastInsertRowid:
      info.lastInsertRowid === undefined ? undefined : Number(info.lastInsertRowid),
  };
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
  private released = false;
  private readonly onRelease?: () => void;

  constructor(databasePath: string, onRelease?: () => void) {
    this.onRelease = onRelease;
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
    this.releaseLock();
  }

  async rollback() {
    if (!this.active) return;
    this.database.exec("ROLLBACK");
    this.active = false;
    this.releaseLock();
  }

  close() {
    if (this.active) {
      try {
        this.database.exec("ROLLBACK");
      } finally {
        this.active = false;
      }
    }
    this.database.close();
    this.releaseLock();
  }

  get closed() {
    return !this.active;
  }

  private releaseLock() {
    if (this.released) return;
    this.released = true;
    this.onRelease?.();
  }
}

class LocalDatabaseClient implements DatabaseClient {
  private readonly database: DatabaseSync;
  private readonly databasePath: string;
  private closed = false;
  /**
   * In-process write serialization. The local driver uses synchronous node:sqlite,
   * so two overlapping BEGIN IMMEDIATE calls would otherwise block the event loop
   * and resolve as SQLITE_BUSY instead of letting the second writer see the first
   * one's committed rows. Queueing write transactions keeps them FIFO so the
   * reservation_slots primary key (not a busy timeout) arbitrates conflicts.
   */
  private writeTail: Promise<void> = Promise.resolve();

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
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const waitForTurn = this.writeTail;
    this.writeTail = waitForTurn.then(() => gate);
    await waitForTurn;
    return new LocalTransaction(this.databasePath, release);
  }

  close() {
    if (this.closed) return;
    this.database.close();
    this.closed = true;
  }
}

type RemoteResult = {
  rows: Array<Record<string, Value>>;
  rowsAffected?: number;
  lastInsertRowid?: bigint | number | undefined;
};

function mapRemoteResult(result: RemoteResult): DatabaseResult {
  return {
    rows: result.rows.map((row) => Object.fromEntries(Object.entries(row))),
    rowsAffected: typeof result.rowsAffected === "number" ? result.rowsAffected : 0,
    lastInsertRowid:
      result.lastInsertRowid === undefined || result.lastInsertRowid === null
        ? undefined
        : Number(result.lastInsertRowid),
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
