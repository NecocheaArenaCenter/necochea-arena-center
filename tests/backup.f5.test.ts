import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  backupFileName,
  createBackup,
  formatBackupStamp,
  hashFile,
  isBackupFileName,
  pruneBackups,
  resolveLocalDatabasePath,
  runRestoreDryRun,
  selectBackupsToPrune,
} from "../lib/db/backup";
import { createTestDatabase, type TestDatabase } from "./helpers/test-db";

let context: TestDatabase;
let root: string;

beforeAll(async () => {
  context = await createTestDatabase();
  root = mkdtempSync(join(tmpdir(), "nac-backup-test-"));
});

afterAll(() => {
  context.cleanup();
  rmSync(root, { recursive: true, force: true });
});

describe("F23 backup naming and retention", () => {
  it("formats sortable backup names", () => {
    const date = new Date(2026, 0, 2, 3, 4, 5);
    expect(formatBackupStamp(date)).toBe("20260102-030405");
    expect(backupFileName(date)).toBe("nac-20260102-030405.db");
    expect(isBackupFileName("nac-20260102-030405.db")).toBe(true);
    expect(isBackupFileName("nac.db")).toBe(false);
    expect(isBackupFileName("otel-20260102-030405.db")).toBe(false);
    expect(isBackupFileName("nac-20260102-030405.db.tmp")).toBe(false);
  });

  it("keeps all backups when there are fewer than the limit", () => {
    const names = ["nac-20260101-000000.db", "nac-20260102-000000.db"];
    expect(selectBackupsToPrune(names, 7)).toEqual([]);
  });

  it("prunes only the oldest matching backups beyond the limit", () => {
    const names = [
      "nac-20260101-000000.db",
      "nac-20260102-000000.db",
      "nac-20260103-000000.db",
      "nac-20260104-000000.db",
      "notas.txt",
      "nac.db",
    ];
    expect(selectBackupsToPrune(names, 2)).toEqual([
      "nac-20260101-000000.db",
      "nac-20260102-000000.db",
    ]);
  });

  it("rejects an invalid retention", () => {
    expect(() => selectBackupsToPrune([], 0)).toThrow(/retención/i);
    expect(() => selectBackupsToPrune([], -1)).toThrow(/retención/i);
  });

  it("prunes on disk without touching files outside the pattern", () => {
    const directory = join(root, "prune-dir");
    mkdirSync(directory, { recursive: true });
    for (const stamp of ["20260101-000000", "20260102-000000", "20260103-000000"]) {
      writeFileSync(join(directory, `nac-${stamp}.db`), "x");
    }
    writeFileSync(join(directory, "keep-me.txt"), "x");

    const pruned = pruneBackups(directory, 1);

    expect(pruned).toEqual(["nac-20260101-000000.db", "nac-20260102-000000.db"]);
    expect(readdirSync(directory).sort()).toEqual(["keep-me.txt", "nac-20260103-000000.db"]);
  });
});

describe("F23 local database resolution", () => {
  it("accepts file: URLs and rejects remote URLs", () => {
    expect(resolveLocalDatabasePath("file:./data/nac.db")).toBe(resolve(process.cwd(), "data/nac.db"));
    expect(() => resolveLocalDatabasePath("libsql://nac.turso.io")).toThrow(/file:/i);
    expect(() => resolveLocalDatabasePath("file:")).toThrow(/ruta/i);
  });
});

describe("F23 backup creation", () => {
  it("creates a consistent snapshot of a WAL database and leaves the live DB untouched", () => {
    const liveBefore = hashFile(context.dbPath);
    const destDir = join(root, "backups-int");

    const result = createBackup({
      sourcePath: context.dbPath,
      destDir,
      keep: 7,
      now: new Date(2026, 5, 7, 12, 0, 0),
    });

    expect(existsSync(result.backupPath)).toBe(true);
    expect(result.integrity).toBe("ok");
    expect(result.schemaMigrations).toBeGreaterThan(0);
    expect(result.profiles).toBe(3);
    expect(result.sizeBytes).toBeGreaterThan(0);
    expect(hashFile(context.dbPath)).toBe(liveBefore);
  });

  it("fails on a missing source database", () => {
    expect(() =>
      createBackup({
        sourcePath: join(root, "missing.db"),
        destDir: join(root, "backups-missing"),
        keep: 7,
      })
    ).toThrow(/No se encontró/i);
  });

  it("fails on an empty source database", () => {
    const empty = join(root, "empty.db");
    writeFileSync(empty, "");
    expect(() =>
      createBackup({ sourcePath: empty, destDir: join(root, "backups-empty"), keep: 7 })
    ).toThrow(/vacía/i);
  });

  it("applies retention after creating a backup", () => {
    const destDir = join(root, "backups-retain");
    mkdirSync(destDir, { recursive: true });
    for (const stamp of ["20260101-000000", "20260102-000000", "20260103-000000"]) {
      writeFileSync(join(destDir, `nac-${stamp}.db`), "x");
    }
    writeFileSync(join(destDir, "keep-me.txt"), "x");

    const result = createBackup({
      sourcePath: context.dbPath,
      destDir,
      keep: 2,
      now: new Date(2026, 0, 4, 0, 0, 0),
    });

    const remaining = readdirSync(destDir);
    expect(remaining.filter(isBackupFileName).sort()).toEqual([
      "nac-20260103-000000.db",
      "nac-20260104-000000.db",
    ]);
    expect(remaining).toContain("keep-me.txt");
    expect(result.pruned).toEqual(["nac-20260101-000000.db", "nac-20260102-000000.db"]);
  });
});

describe("F23 restore dry-run", () => {
  it("verifies a backup in a temp copy and never touches the live DB", () => {
    const backup = createBackup({
      sourcePath: context.dbPath,
      destDir: join(root, "backups-restore"),
      keep: 7,
      now: new Date(2026, 6, 1, 9, 30, 0),
    }).backupPath;

    const liveBefore = hashFile(context.dbPath);
    const mtimeBefore = statSync(context.dbPath).mtimeMs;

    const result = runRestoreDryRun({ backupPath: backup, tempRoot: join(root, "tmp-restore") });

    expect(result.integrity).toBe("ok");
    expect(result.schemaMigrations).toBeGreaterThan(0);
    expect(result.profiles).toBe(3);
    expect(existsSync(result.tempPath)).toBe(false);
    expect(hashFile(context.dbPath)).toBe(liveBefore);
    expect(statSync(context.dbPath).mtimeMs).toBe(mtimeBefore);
  });

  it("fails on a missing backup and on a corrupt copy", () => {
    expect(() =>
      runRestoreDryRun({ backupPath: join(root, "nope.db"), tempRoot: join(root, "tmp-nope") })
    ).toThrow(/No se encontró/i);

    const corrupt = join(root, "corrupt.db");
    writeFileSync(corrupt, "esto no es una base SQLite");
    expect(() =>
      runRestoreDryRun({ backupPath: corrupt, tempRoot: join(root, "tmp-corrupt") })
    ).toThrow();
    expect(existsSync(join(root, "tmp-corrupt", "restore-check.db"))).toBe(false);
  });
});