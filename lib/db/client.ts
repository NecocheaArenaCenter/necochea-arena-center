import "server-only";
import { createDatabaseClient, type DatabaseClient } from "@/lib/db/driver";

const globalForDatabase = globalThis as typeof globalThis & {
  nacDatabase?: DatabaseClient;
};

function getDatabaseConfig() {
  const configuredUrl = process.env.LIBSQL_URL;
  const isVercel = process.env.VERCEL === "1";

  if (!configuredUrl && (process.env.NODE_ENV === "production" || isVercel)) {
    throw new Error("LIBSQL_URL debe configurarse para conectar la base de datos de producción.");
  }

  const url = configuredUrl || "file:./data/nac.db";
  const authToken = process.env.LIBSQL_AUTH_TOKEN;

  if (isVercel && url.startsWith("file:")) {
    throw new Error("Vercel requiere una base Turso/libSQL remota; los archivos locales no persisten.");
  }
  if (!url.startsWith("file:") && !authToken) {
    throw new Error("LIBSQL_AUTH_TOKEN es obligatorio para conectarse a una base libSQL remota.");
  }

  if (url.startsWith("file:")) {
    const filePath = url.slice("file:".length);
    if (!filePath) {
      throw new Error("LIBSQL_URL debe incluir la ruta del archivo SQLite.");
    }
  }

  return { url, authToken };
}

export function getDatabase(): DatabaseClient {
  if (!globalForDatabase.nacDatabase) {
    const config = getDatabaseConfig();
    globalForDatabase.nacDatabase = createDatabaseClient(config.url, config.authToken);
  }

  return globalForDatabase.nacDatabase;
}
