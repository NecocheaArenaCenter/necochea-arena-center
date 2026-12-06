// F10 - shared contiguous-PC allocation.
//
// Plain ESM with no dependencies so both the TypeScript reservation service
// (lib/reservations/service.ts) and the standalone admin server
// (admin/server.mjs) import the exact same logic.
//
// One PC per player for the whole interval is a hard invariant: this module
// never invents, duplicates or re-uses a box. It only reorders the set of PCs
// that the caller already proved free for every slot of the interval.
//
// "Contiguous" means a same-side run of consecutive numbers (A1-A6 / B1-B6).

export const MAX_TEAM_SIZE = 6;

export const CONTIGUITY_WARNING =
  "Algunos jugadores no estar\u00e1n en PCs contiguas. Si quer\u00e9s que est\u00e9n juntos, busc\u00e1 otro horario.";

const SIDE_ORDER = { A: 0, B: 1 };

function sortBoxes(boxes) {
  return [...boxes].sort((left, right) => {
    if (left.side !== right.side) return SIDE_ORDER[left.side] - SIDE_ORDER[right.side];
    return left.number - right.number;
  });
}

function normalizeFree(freeBoxes) {
  const seen = new Set();
  const normalized = [];
  for (const box of freeBoxes ?? []) {
    if (!box || typeof box.id !== "string") continue;
    if (box.side !== "A" && box.side !== "B") continue;
    const number = Number(box.number);
    if (!Number.isInteger(number)) continue;
    if (seen.has(box.id)) continue;
    seen.add(box.id);
    normalized.push({ id: box.id, side: box.side, number });
  }
  return sortBoxes(normalized);
}

function parseBoxId(value) {
  if (typeof value !== "string") return null;
  const match = /^([AB])(\d+)$/.exec(value.trim());
  if (!match) return null;
  return { side: match[1], number: Number(match[2]) };
}

function toSideNumber(value) {
  if (typeof value === "string") return parseBoxId(value);
  if (
    value &&
    (value.side === "A" || value.side === "B") &&
    Number.isInteger(Number(value.number))
  ) {
    return { side: value.side, number: Number(value.number) };
  }
  return null;
}

function numbersForSide(free, side) {
  return free
    .filter((box) => box.side === side)
    .map((box) => box.number)
    .sort((left, right) => left - right);
}

function runsForSide(numbers, side) {
  const runs = [];
  let start = null;
  let previous = null;
  for (const number of numbers) {
    if (start === null) {
      start = number;
      previous = number;
      continue;
    }
    if (number === previous + 1) {
      previous = number;
      continue;
    }
    runs.push({ side, start, end: previous, length: previous - start + 1 });
    start = number;
    previous = number;
  }
  if (start !== null) {
    runs.push({ side, start, end: previous, length: previous - start + 1 });
  }
  return runs;
}

function allRuns(free) {
  return [
    ...runsForSide(numbersForSide(free, "A"), "A"),
    ...runsForSide(numbersForSide(free, "B"), "B"),
  ];
}

function largestRun(free) {
  return allRuns(free).reduce(
    (best, run) => (run.length > best.length ? run : best),
    { side: null, start: 0, end: 0, length: 0 }
  );
}

function boxesInRun(free, side, start, count) {
  const byNumber = new Map(
    free.filter((box) => box.side === side).map((box) => [box.number, box])
  );
  const picked = [];
  for (let number = start; number < start + count; number += 1) {
    const box = byNumber.get(number);
    if (box) picked.push(box);
  }
  return picked;
}

/** True when the boxes are a same-side run of consecutive numbers (0/1 box counts). */
export function isContiguous(boxes) {
  if (boxes.length <= 1) return true;
  const normalized = [];
  for (const box of boxes) {
    const value = toSideNumber(box);
    if (!value) return false;
    normalized.push(value);
  }
  const side = normalized[0].side;
  if (normalized.some((box) => box.side !== side)) return false;
  const numbers = normalized.map((box) => box.number).sort((left, right) => left - right);
  for (let index = 1; index < numbers.length; index += 1) {
    if (numbers[index] !== numbers[index - 1] + 1) return false;
  }
  return true;
}

/** Describe an already-chosen set of boxes: ids, contiguity and warning. */
export function evaluateAllocation(boxes) {
  const contiguous = isContiguous(boxes);
  return {
    boxes: boxes.map((box) => {
      if (box && typeof box === "object" && typeof box.id === "string") return box.id;
      const value = toSideNumber(box);
      return value ? `${value.side}${value.number}` : String(box);
    }),
    contiguous,
    warning: contiguous ? null : CONTIGUITY_WARNING,
  };
}

/** Free-box summary used by availability endpoints and team-size caps. */
export function summarizeFreeBoxes(freeBoxes) {
  const free = normalizeFree(freeBoxes);
  return {
    freeCount: free.length,
    perSide: {
      A: free.filter((box) => box.side === "A").length,
      B: free.filter((box) => box.side === "B").length,
    },
    bestRun: largestRun(free).length,
    maxTeamSize: Math.min(free.length, MAX_TEAM_SIZE),
  };
}

/**
 * Allocate boxes for a team: prefer a same-side contiguous run of the requested
 * length, otherwise take the largest run and scatter the remainder. Never
 * double-assigns; the caller must pass only boxes free for the whole interval.
 */
export function allocateBoxes(input) {
  const free = normalizeFree(input && input.freeBoxes);
  const summary = summarizeFreeBoxes(free);
  const requested = Number.isFinite(input && input.teamSize) ? Math.floor(input.teamSize) : 0;
  const preferredId =
    input && typeof input.preferredBoxId === "string" ? input.preferredBoxId : null;
  const wanted = Math.max(0, Math.min(requested, free.length));

  if (wanted === 0) {
    return {
      boxes: [],
      contiguous: true,
      warning: null,
      maxTeamSize: summary.maxTeamSize,
      perSide: summary.perSide,
      bestRun: summary.bestRun,
    };
  }

  const preferred = preferredId ? free.find((box) => box.id === preferredId) : null;
  const fitting = allRuns(free).filter((run) => run.length >= wanted);
  let chosen = [];

  if (fitting.length > 0) {
    fitting.sort((left, right) => {
      const leftHasPreferred =
        preferred &&
        preferred.side === left.side &&
        preferred.number >= left.start &&
        preferred.number <= left.end
          ? 0
          : 1;
      const rightHasPreferred =
        preferred &&
        preferred.side === right.side &&
        preferred.number >= right.start &&
        preferred.number <= right.end
          ? 0
          : 1;
      if (leftHasPreferred !== rightHasPreferred) return leftHasPreferred - rightHasPreferred;
      if (left.length !== right.length) return right.length - left.length;
      if (left.side !== right.side) return SIDE_ORDER[left.side] - SIDE_ORDER[right.side];
      return left.start - right.start;
    });
    const run = fitting[0];
    let start = run.start;
    if (
      preferred &&
      preferred.side === run.side &&
      preferred.number >= run.start &&
      preferred.number <= run.end
    ) {
      const half = Math.floor((wanted - 1) / 2);
      start = Math.min(Math.max(preferred.number - half, run.start), run.end - wanted + 1);
    }
    chosen = boxesInRun(free, run.side, start, wanted);
  } else {
    const run = largestRun(free);
    if (run.length > 0) {
      const runBoxes = boxesInRun(free, run.side, run.start, run.length);
      const used = new Set(runBoxes.map((box) => box.id));
      const remainder = free
        .filter((box) => !used.has(box.id))
        .sort((left, right) => {
          const leftSame = left.side === run.side ? 0 : 1;
          const rightSame = right.side === run.side ? 0 : 1;
          if (leftSame !== rightSame) return leftSame - rightSame;
          if (left.side !== right.side) return SIDE_ORDER[left.side] - SIDE_ORDER[right.side];
          return left.number - right.number;
        })
        .slice(0, wanted - runBoxes.length);
      chosen = [...runBoxes, ...remainder];
    }
  }

  chosen = sortBoxes(chosen);
  const contiguous = chosen.length === wanted && isContiguous(chosen);
  return {
    boxes: chosen.map((box) => box.id),
    contiguous,
    warning: contiguous ? null : CONTIGUITY_WARNING,
    maxTeamSize: summary.maxTeamSize,
    perSide: summary.perSide,
    bestRun: summary.bestRun,
  };
}
