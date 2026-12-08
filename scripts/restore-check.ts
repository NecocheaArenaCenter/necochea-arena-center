import { loadEnvConfig } from "@next/env";
import { statSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { hashFile, resolveLocalDatabasePath, runRestoreDryRun } from "../lib/db/backup";

type CliOptions = {
  backupPath?: string;
  source?: string;
  tempRoot?: string;
  help: boolean;
};

function parseArgs(argv: string[]): CliOptions {
  const options: CliOptions = { help: false };
  const positionals: string[] = [];

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--help" || arg === "-h") {
      options.help = true;
    } else if (arg === "--source") {
      const value = argv[index + 1];
      if (!value) throw new Error("--source requiere un valor.");
      options.source = value;
      index += 1;
    } else if (arg.startsWith("--source=")) {
      options.source = arg.slice("--source=".length);
    } else if (arg.startsWith("-")) {
      throw new Error(`Argumento desconocido: "${arg}". Usá --help para ver las opciones.`);
    } else {
      positionals.push(arg);
    }
  }

  if (positionals.length > 1) {
    throw new Error("Pasá un solo archivo de backup.");
  }
  options.backupPath = positionals[0];
  return options;
}

function printUsage(): void {
  console.info(`Uso: npm run db:restore-check -- <archivo-backup> [opciones]

Copia el backup a un directorio temporal, verifica integridad y cuenta filas.
Nunca sobrescribe data/nac.db.

Opciones:
  --source <file>   Base viva a comparar por hash (default: LIBSQL_URL, si no file:./data/nac.db).
  -h, --help        Muestra esta ayuda.`);
}

function isMainModule(metaUrl: string): boolean {
  const entry = process.argv[1];
  return Boolean(entry) && resolve(entry) === fileURLToPath(metaUrl);
}

function main(): void {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    printUsage();
    return;
  }
  if (!options.backupPath) {
    throw new Error("Indicá el archivo de backup. Ejemplo: npm run db:restore-check -- data/backups/nac-20260101-030405.db");
  }

  loadEnvConfig(process.cwd());

  const livePath = options.source
    ? resolve(process.cwd(), options.source)
    : resolveLocalDatabasePath();

  const hashBefore = hashFile(livePath);
  const mtimeBefore = statSync(livePath).mtimeMs;
  const result = runRestoreDryRun({ backupPath: options.backupPath });
  const hashAfter = hashFile(livePath);
  const mtimeAfter = statSync(livePath).mtimeMs;

  if (hashBefore !== hashAfter || mtimeBefore !== mtimeAfter) {
    throw new Error(
      "La base viva cambió durante el restore-check; abortando para no enmascarar una escritura."
    );
  }

  console.info(`Restore dry-run OK: ${result.backupPath}`);
  console.info(`  copia temporal: ${result.tempPath} (eliminada)`);
  console.info(`  tamaño: ${result.sizeBytes} bytes`);
  console.info(`  integrity_check: ${result.integrity}`);
  console.info(`  schema_migrations: ${result.schemaMigrations}`);
  console.info(`  profiles: ${result.profiles}`);
  console.info(`  base viva intacta: sha256 ${hashAfter}`);
}

if (isMainModule(import.meta.url)) {
  try {
    main();
  } catch (error) {
    console.error("Falló el restore dry-run.");
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}