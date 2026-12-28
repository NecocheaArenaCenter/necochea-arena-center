import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

function readSource(relative: string) {
  return readFileSync(fileURLToPath(new URL("../" + relative, import.meta.url)), "utf8");
}

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// Returns the inner content of a brace-delimited block that starts at `openIndex` (which must point at "{").
function extractBraceBlock(source: string, openIndex: number) {
  expect(source[openIndex]).toBe("{");
  let depth = 0;
  for (let i = openIndex; i < source.length; i += 1) {
    if (source[i] === "{") depth += 1;
    else if (source[i] === "}") {
      depth -= 1;
      if (depth === 0) {
        return { content: source.slice(openIndex + 1, i), end: i };
      }
    }
  }
  throw new Error("Unbalanced braces in source");
}

// Finds the first block whose selector is exactly `selector` (case-sensitive, whitespace tolerant).
function findRuleBlock(css: string, selector: string) {
  const regex = new RegExp(`${escapeRegExp(selector)}\\s*\\{`, "g");
  const match = regex.exec(css);
  if (!match) return null;
  const openIndex = match.index + match[0].length - 1;
  const { content } = extractBraceBlock(css, openIndex);
  return { index: match.index, content };
}

function findAllBlocks(css: string, atRule: string) {
  const results: Array<{ index: number; content: string }> = [];
  const regex = new RegExp(`${escapeRegExp(atRule)}\\s*\\{`, "g");
  let match: RegExpExecArray | null;
  while ((match = regex.exec(css)) !== null) {
    const openIndex = match.index + match[0].length - 1;
    const { content, end } = extractBraceBlock(css, openIndex);
    results.push({ index: match.index, content });
    regex.lastIndex = end + 1;
  }
  return results;
}

describe("F45 branded home loader", () => {
  it("renders a branded full-viewport loader as the home Suspense fallback", () => {
    const source = readSource("app/page.tsx");
    expect(source).toMatch(/import\s+Image\s+from\s+["']next\/image["']\s*;/);
    const homeIndex = source.indexOf("function Home(");
    const contentIndex = source.indexOf("async function HomeContent");
    expect(homeIndex).toBeGreaterThanOrEqual(0);
    expect(contentIndex).toBeGreaterThan(homeIndex);
    const homeBlock = source.slice(homeIndex, contentIndex);

    expect(homeBlock).toContain("<Suspense");
    expect(homeBlock).toContain("<Image");
    expect(homeBlock).toContain("fallback={");
    expect(homeBlock).toContain('className="home-loader"');
    expect(homeBlock).toContain('aria-busy="true"');
    expect(homeBlock).toContain('className="home-loader__logo"');
    expect(homeBlock).toContain('src="/images/logo-nac.png"');
    expect(homeBlock).toContain('alt=""');
    expect(homeBlock).toContain("width={2156}");
    expect(homeBlock).toContain("height={729}");
    expect(homeBlock).toContain(
      'sizes="(max-width: 450px) 180px, (max-width: 575px) 40vw, 230px"'
    );
    expect(homeBlock).toMatch(/\bpriority\b/);
    expect(homeBlock).toContain('className="sr-only"');
    expect(homeBlock).toContain('role="status"');
    expect(homeBlock).toContain("Cargando…");
    expect(homeBlock).toContain("<HomeContent");
  });

  it("removes the old visible loading text from the home page", () => {
    const source = readSource("app/page.tsx");
    expect(source).not.toContain("CARGANDO NECOCHEA ARENA CENTER");
  });

  it("keeps the calendar Suspense fallback untouched", () => {
    const source = readSource("app/page.tsx");
    expect(source).toContain("Cargando disponibilidad…");
    expect(source).toContain("booking-calendar--loading");
  });

  it("does not add an app/loading.tsx route fallback", () => {
    const loadingPath = fileURLToPath(new URL("../app/loading.tsx", import.meta.url));
    expect(existsSync(loadingPath)).toBe(false);
  });

  it("defines the full-viewport home loader shell styles", () => {
    const css = readSource("app/globals.css");
    const rule = findRuleBlock(css, ".home-loader");
    expect(rule).not.toBeNull();
    const body = rule!.content;

    expect(body).toMatch(/min-height\s*:\s*100svh\s*;/);
    expect(body).toMatch(/background(?:-color)?\s*:\s*#090b0b\s*;/i);
    expect(body).toMatch(/display\s*:\s*grid\s*;/);
    expect(body).toMatch(/place-items\s*:\s*center\s*;/);
    expect(body).toMatch(/pointer-events\s*:\s*none\s*;/);
    expect(body).toMatch(/padding\s*:\s*[^;]*env\(\s*safe-area-inset-top\s*\)/);
    expect(body).toMatch(/env\(\s*safe-area-inset-bottom\s*\)/);
  });

  it("sizes and animates the loader logo with the expected contract", () => {
    const css = readSource("app/globals.css");
    const rule = findRuleBlock(css, ".home-loader__logo");
    expect(rule).not.toBeNull();
    const body = rule!.content;

    expect(body).toMatch(/width\s*:\s*clamp\(\s*180px\s*,\s*[^,]+,\s*230px\s*\)\s*;/);
    expect(body).toMatch(/height\s*:\s*auto\s*;/);
    expect(body).toMatch(/opacity\s*:\s*0\s*;/);
    expect(body).toMatch(
      /animation\s*:\s*home-loader-in\s+500ms\s+ease-out\s+250ms\s+both\s*;/
    );

    const keyframes = findAllBlocks(css, "@keyframes home-loader-in");
    expect(keyframes.length).toBeGreaterThanOrEqual(1);
    const frames = keyframes[0].content;
    expect(frames).toMatch(/opacity\s*:\s*0\s*;/);
    expect(frames).toMatch(/opacity\s*:\s*1\s*;/);
    expect(frames).toMatch(/scale\(\s*0\.96\s*\)/);
    expect(frames).toMatch(/scale\(\s*1\s*\)/);
  });

  it("provides the sr-only utility", () => {
    const css = readSource("app/globals.css");
    const rule = findRuleBlock(css, ".sr-only");
    expect(rule).not.toBeNull();
    expect(rule!.content).toMatch(/position\s*:\s*absolute\s*;/);
    expect(rule!.content).toMatch(/width\s*:\s*1px\s*;/);
    expect(rule!.content).toMatch(/height\s*:\s*1px\s*;/);
    expect(rule!.content).toMatch(/overflow\s*:\s*hidden\s*;/);
  });

  it("overrides loader motion after the global reduced-motion block", () => {
    const css = readSource("app/globals.css");
    const mediaBlocks = findAllBlocks(css, "@media (prefers-reduced-motion: reduce)");
    expect(mediaBlocks.length).toBeGreaterThanOrEqual(2);

    const globalBlock = mediaBlocks.find((block) => /scroll-behavior\s*:\s*auto/.test(block.content));
    expect(globalBlock).toBeDefined();

    const loaderBlock = mediaBlocks.find((block) => {
      const rule = findRuleBlock(block.content, ".home-loader__logo");
      return rule !== null && /animation\s*:\s*none\s*!important/.test(rule.content);
    });
    expect(loaderBlock).toBeDefined();

    expect(loaderBlock!.content).toMatch(/animation\s*:\s*none\s*!important/);
    expect(loaderBlock!.content).toMatch(/transform\s*:\s*none\s*;/);
    expect(loaderBlock!.content).toMatch(/opacity\s*:\s*1\s*;/);
    expect(loaderBlock!.index).toBeGreaterThan(globalBlock!.index);
  });
});
