// Type declarations for lib/pc-agent/registry.mjs (shared runtime module).
import type { DatabaseSync } from "node:sqlite";

export type PcAgentRow = {
  id: string;
  hostname: string;
  display_name: string;
  ip: string;
  token_hash: string;
  last_seen: string | null;
  state: "idle" | "locked" | "warning" | "rebooting";
  agent_mode: "tray" | "service";
  version: string;
  uptime_seconds: number;
  locked: 0 | 1;
  created_at: string;
};

export type RegisterAgentInput = {
  id: string;
  displayName: string;
  hostname?: string;
  ip?: string;
  force?: boolean;
};

export type RegisterAgentResult = {
  token: string;
  agent: PcAgentRow;
};

export function generateAgentToken(): string;

export function hashAgentToken(token: string): string;

export function verifyAgentToken(token: string, hash: string): boolean;

export function registerAgentSync(
  db: DatabaseSync,
  input: RegisterAgentInput
): RegisterAgentResult;
