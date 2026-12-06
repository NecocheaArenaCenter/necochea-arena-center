import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";

// Password hashing shared by the Next.js app and exercised by the admin server
// (which re-implements the exact same format in plain ESM). Keeping it in a
// server-only-free module lets tests verify hashes without pulling in next/headers.
export const SCRYPT_PARAMETERS = { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

function hashPassword(password: string, salt: Buffer) {
  return new Promise<Buffer>((resolve, reject) => {
    scrypt(password, salt, 64, SCRYPT_PARAMETERS, (error, derivedKey) => {
      if (error) reject(error);
      else resolve(derivedKey);
    });
  });
}

export async function createPasswordHash(password: string) {
  const salt = randomBytes(16);
  const derivedKey = await hashPassword(password, salt);
  return `scrypt$16384$8$1$${salt.toString("base64url")}$${derivedKey.toString("base64url")}`;
}

export async function verifyPassword(password: string, encodedHash: string) {
  const [algorithm, cost, blockSize, parallelization, saltText, hashText] = encodedHash.split("$");
  if (
    algorithm !== "scrypt" ||
    cost !== "16384" ||
    blockSize !== "8" ||
    parallelization !== "1" ||
    !saltText ||
    !hashText
  ) {
    return false;
  }

  const expectedHash = Buffer.from(hashText, "base64url");
  const actualHash = await hashPassword(password, Buffer.from(saltText, "base64url"));
  return expectedHash.length === actualHash.length && timingSafeEqual(expectedHash, actualHash);
}
