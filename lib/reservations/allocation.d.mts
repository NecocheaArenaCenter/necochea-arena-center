// Type declarations for allocation.mjs (shared runtime module).
export type AllocBoxSide = "A" | "B";

export type AllocBox = {
  id: string;
  side: AllocBoxSide;
  number: number;
};

export type AllocationResult = {
  boxes: string[];
  contiguous: boolean;
  warning: string | null;
  maxTeamSize: number;
  perSide: { A: number; B: number };
  bestRun: number;
};

export type FreeBoxSummary = {
  freeCount: number;
  perSide: { A: number; B: number };
  bestRun: number;
  maxTeamSize: number;
};

export const MAX_TEAM_SIZE: number;
export const CONTIGUITY_WARNING: string;

export function isContiguous(boxes: ReadonlyArray<AllocBox | string>): boolean;

export function evaluateAllocation(boxes: ReadonlyArray<AllocBox | string>): {
  boxes: string[];
  contiguous: boolean;
  warning: string | null;
};

export function summarizeFreeBoxes(freeBoxes: ReadonlyArray<AllocBox>): FreeBoxSummary;

export function allocateBoxes(input: {
  freeBoxes: ReadonlyArray<AllocBox>;
  teamSize: number;
  preferredBoxId?: string | null;
}): AllocationResult;
