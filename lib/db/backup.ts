import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  unlinkSync,
} from "node:fs";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";

/** Carpeta por defecto de backups, relativa a la raíz del repositorio. */
export const DEFAULT_BACKUP_DIR = "data/backups";
/** Retención por defecto: 7 copias locales. */
export const DEFAULT_RETENTION = 7;

/** Patrón estricto de nombres de backup: nac-YYYYMMDD-HHmmss.db */
const BACKUP_FILE_PATTERN = /^nac-\d{8}-\d{6}\.db$/;

export type BackupOptions = {
  /** Ruta absoluta o relativa de la base a copiar (se resuelve contra cwd). */
  sourcePath: string;
  /** Carpeta destino de los backups. */
  destDir: string;
  /** Cantidad de copias a retener; debe ser >= 1. */
  keep?: number;
  /** Fecha usada para el nombre del archivo (inyectable para tests). */
  now?: Date;
};

export type BackupResult = {
  backupPath: string;
  sizeBytes: number;
  integrity: string;
  schemaMigrations: number;
  profiles: number;
  pruned: string[];
};

export type RestoreCheckOptions = {
  backupPath: string;
  /** Base temporal donde se hace la copia de prueba (por defecto os.tmpdir()). */
  tempRoot?: string;
};

export type RestoreCheckResult = {
  backupPath: string;
  tempPath: string;
  sizeBytes: number;
  integrity: string;
  schemaMigrations: number;
  profiles: number;
};

export type DatabaseInspection = {
  integrity: string;
  schemaMigrations: number;
  profiles: number;
};

export function formatBackupStamp(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  const datePart = `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}`;
  const timePart = `${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
  return `${datePart}-${timePart}`;
}

export function backupFileName(date: Date): string {
  return `nac-${formatBackupStamp(date)}.db`;
}

export function isBackupFileName(name: string): boolean {
  return BACKUP_FILE_PATTERN.test(name);
}

/**
 * Resuelve la base local desde LIBSQL_URL. Solo acepta URLs `file:`; una URL
 * remota (Turso/libSQL) se rechaza porque este tooling es local-only.
 */
export function resolveLocalDatabasePath(url: string | undefined = process.env.LIBSQL_URL): string {
  const configured = url && url.trim() ? url.trim() : "file:./data/nac.db";
  if (!configured.startsWith("file:")) {
    throw new Error(
      `Solo se admiten backups locales. LIBSQL_URL "${configured}" no empieza con "file:".`
    );
  }
  const encodedPath = configured.slice("file:".length);
  if (!encodedPath.trim()) {
    throw new Error(
      'LIBSQL_URL debe incluir la ruta del archivo SQLite (por ejemplo "file:./data/nac.db").'
    );
  }
  return resolve(process.cwd(), decodeURIComponent(encodedPath));
}

/**
 * Devuelve los nombres de backup que sobran para una retención dada. El nombre
 * ordena cronológicamente porque usa timestamp con cero a la izquierda. Solo
 * considera archivos que cumplen el patrón `nac-YYYYMMDD-HHmmss.db`.
 */
export function selectBackupsToPrune(fileNames: string[], keep: number): string[] {
  if (!Number.isInteger(keep) || keep < 1) {
    throw new Error(`La retención debe ser un entero mayor o igual a 1 (recibido: ${keep}).`);
  }
  const backups = fileNames.filter(isBackupFileName).sort();
  if (backups.length <= keep) return [];
  return backups.slice(0, backups.length - keep);
}

/** Borra los backups sobrantes de una carpeta y devuelve los nombres borrados. */
export function pruneBackups(directory: string, keep: number): string[] {
  if (!existsSync(directory)) return [];
  const toDelete = selectBackupsToPrune(readdirSync(directory), keep);
  for (const name of toDelete) {
    unlinkSync(join(directory, name));
  }
  return toDelete;
}

function sqlStringLiteral(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

function countRows(database: DatabaseSync, table: string): number {
  // El nombre de tabla es una constante interna, nunca entrada del usuario.
  const row = database.prepare(`SELECT COUNT(*) AS count FROM ${table}`).get() as
    | { count?: number | bigint }
    | undefined;
  return Number(row?.count ?? 0);
}

/** Abre una base en solo lectura y verifica integridad + tablas clave. */
export function inspectDatabase(databasePath: string): DatabaseInspection {
  const database = new DatabaseSync(databasePath, { readOnly: true });
  try {
    const rows = database.prepare("PRAGMA integrity_check").all() as Array<{
      integrity_check?: string;
    }>;
    const messages = rows
      .map((row) => (typeof row.integrity_check === "string" ? row.integrity_check : ""))
      .filter(Boolean);
    const integrity =
      messages.length === 1 && messages[0] === "ok" ? "ok" : messages.join("; ") || "desconocido";
    return {
      integrity,
      schemaMigrations: countRows(database, "schema_migrations"),
      profiles: countRows(database, "profiles"),
    };
  } finally {
    database.close();
  }
}

/**
 * Crea un snapshot consistente con `VACUUM INTO` sobre una conexión de solo
 * lectura, por lo que incluye el contenido del WAL sin escribir en la base viva.
 * Verifica la copia, corre un smoke query y aplica la retención.
 */
export function createBackup(options: BackupOptions): BackupResult {
  const { keep = DEFAULT_RETENTION, now = new Date() } = options;
  const sourcePath = resolve(process.cwd(), options.sourcePath);
  const destDir = resolve(process.cwd(), options.destDir);

  if (!existsSync(sourcePath)) {
    throw new Error(`No se encontró la base SQLite de origen: ${sourcePath}`);
  }
  const sourceStat = statSync(sourcePath);
  if (!sourceStat.isFile() || sourceStat.size === 0) {
    throw new Error(`La base de origen está vacía o no es un archivo: ${sourcePath}`);
  }

  mkdirSync(destDir, { recursive: true });
  const backupPath = join(destDir, backupFileName(now));
  if (existsSync(backupPath)) {
    throw new Error(`Ya existe un backup con ese nombre: ${backupPath}`);
  }

  let created = false;
  try {
    const source = new DatabaseSync(sourcePath, { readOnly: true });
    try {
      source.exec(`VACUUM INTO ${sqlStringLiteral(backupPath)}`);
    } finally {
      source.close();
    }
    created = true;

    const inspection = inspectDatabase(backupPath);
    if (inspection.integrity !== "ok") {
      throw new Error(`La copia falló PRAGMA integrity_check: ${inspection.integrity}`);
    }
    if (inspection.schemaMigrations < 1) {
      throw new Error("La copia no contiene migraciones aplicadas (schema_migrations vacío).");
    }

    const pruned = pruneBackups(destDir, keep);
    return {
      backupPath,
      sizeBytes: statSync(backupPath).size,
      ...inspection,
      pruned,
    };
  } catch (error) {
    if (created && existsSync(backupPath)) {
      rmSync(backupPath, { force: true });
    }
    throw error;
  }
}

/**
 * Ensayo de restore: copia el backup a un directorio temporal, verifica
 * integridad y cuenta filas. Nunca escribe ni abre la base viva.
 */
export function runRestoreDryRun(options: RestoreCheckOptions): RestoreCheckResult {
  const backupPath = resolve(process.cwd(), options.backupPath);
  if (!existsSync(backupPath)) {
    throw new Error(`No se encontró el backup: ${backupPath}`);
  }
  const backupStat = statSync(backupPath);
  if (!backupStat.isFile() || backupStat.size === 0) {
    throw new Error(`El backup está vacío o no es un archivo: ${backupPath}`);
  }

  const tempRoot = options.tempRoot ?? tmpdir();
  mkdirSync(tempRoot, { recursive: true });
  const workDir = mkdtempSync(join(tempRoot, "nac-restore-check-"));
  const tempPath = join(workDir, "restore-check.db");
  try {
    copyFileSync(backupPath, tempPath);
    const inspection = inspectDatabase(tempPath);
    if (inspection.integrity !== "ok") {
      throw new Error(`La copia temporaria del backup falló integrity_check: ${inspection.integrity}`);
    }
    if (inspection.schemaMigrations < 1) {
      throw new Error("El backup no contiene migraciones aplicadas (schema_migrations vacío).");
    }
    return {
      backupPath,
      tempPath,
      sizeBytes: backupStat.size,
      ...inspection,
    };
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
}

/** SHA-256 de un archivo, para probar que una operación no tocó la base viva. */
export function hashFile(path: string): string {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}