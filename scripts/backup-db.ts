import { loadEnvConfig } from "@next/env";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  DEFAULT_BACKUP_DIR,
  DEFAULT_RETENTION,
  createBackup,
  resolveLocalDatabasePath,
} from "../lib/db/backup";

type CliOptions = {
  keep: number;
  destDir?: string;
  source?: string;
  help: boolean;
};

function parseKeep(value: string): number {
  const keep = Number(value);
  if (!Number.isInteger(keep) || keep < 1) {
    throw new Error(`--keep debe ser un entero mayor o igual a 1 (recibido: "${value}").`);
  }
  return keep;
}

function parseArgs(argv: string[]): CliOptions {
  const options: CliOptions = {
    keep: process.env.NAC_BACKUP_KEEP ? parseKeep(process.env.NAC_BACKUP_KEEP) : DEFAULT_RETENTION,
    help: false,
  };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--help" || arg === "-h") {
      options.help = true;
    } else if (arg === "--keep") {
      const value = argv[index + 1];
      if (!value) throw new Error("--keep requiere un valor.");
      options.keep = parseKeep(value);
      index += 1;
    } else if (arg.startsWith("--keep=")) {
      options.keep = parseKeep(arg.slice("--keep=".length));
    } else if (arg === "--dest") {
      const value = argv[index + 1];
      if (!value) throw new Error("--dest requiere un valor.");
      options.destDir = value;
      index += 1;
    } else if (arg.startsWith("--dest=")) {
      options.destDir = arg.slice("--dest=".length);
    } else if (arg === "--source") {
      const value = argv[index + 1];
      if (!value) throw new Error("--source requiere un valor.");
      options.source = value;
      index += 1;
    } else if (arg.startsWith("--source=")) {
      options.source = arg.slice("--source=".length);
    } else {
      throw new Error(`Argumento desconocido: "${arg}". Usá --help para ver las opciones.`);
    }
  }

  return options;
}

function printUsage(): void {
  console.info(`Uso: npm run db:backup -- [opciones]

Crea un snapshot consistente (VACUUM INTO) de la base SQLite local.

Opciones:
  --keep <N>        Cantidad de backups a retener (default: ${DEFAULT_RETENTION}, env NAC_BACKUP_KEEP).
  --dest <dir>      Carpeta destino (default: ${DEFAULT_BACKUP_DIR}, env NAC_BACKUP_DIR).
  --source <file>   Base de origen (default: LIBSQL_URL, si no file:./data/nac.db).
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

  loadEnvConfig(process.cwd());

  const sourcePath = options.source
    ? resolve(process.cwd(), options.source)
    : resolveLocalDatabasePath();
  const destDir = resolve(
    process.cwd(),
    options.destDir ?? process.env.NAC_BACKUP_DIR ?? DEFAULT_BACKUP_DIR
  );

  const result = createBackup({ sourcePath, destDir, keep: options.keep });

  console.info(`Backup creado: ${result.backupPath}`);
  console.info(`  tamaño: ${result.sizeBytes} bytes`);
  console.info(`  integrity_check: ${result.integrity}`);
  console.info(`  schema_migrations: ${result.schemaMigrations}`);
  console.info(`  profiles: ${result.profiles}`);
  if (result.pruned.length > 0) {
    console.info(`  backups podados por retención (${options.keep}): ${result.pruned.join(", ")}`);
  }
}

if (isMainModule(import.meta.url)) {
  try {
    main();
  } catch (error) {
    console.error("No se pudo crear el backup de NAC.");
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}