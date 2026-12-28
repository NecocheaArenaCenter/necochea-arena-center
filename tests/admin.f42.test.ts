import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as ts from "typescript";
import { describe, expect, it } from "vitest";

const root = path.resolve(fileURLToPath(new URL("..", import.meta.url)));

function readSource(relative: string) {
  return readFileSync(path.join(root, relative), "utf8");
}

function tsxFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...tsxFiles(full));
    else if (entry.name.endsWith(".tsx")) out.push(full);
  }
  return out;
}

describe("F42 calendar accent rendering", () => {
  it("uses real UTF-8 accents in Calendar.tsx text and aria-labels", () => {
    const calendar = readSource("admin/src/screens/Calendar.tsx");
    expect(calendar).not.toContain("\\u00ed");
    expect(calendar).not.toContain("D\\u00eda");
    expect(calendar).not.toContain("d\\u00eda");
    expect(calendar).not.toContain("Pod\\u00e9s");
    expect(calendar).toContain('aria-label="Día anterior"');
    expect(calendar).toContain('aria-label="Día siguiente"');
    expect(calendar).toContain("‹ Día anterior");
    expect(calendar).toContain("Día siguiente ›");
    expect(calendar).toContain("Reservas del día");
    expect(calendar).toContain("Podés");
    expect(calendar).toContain("tocá un día");
    expect(calendar).toContain("Día seleccionado");
  });

  it("leaves no literal Unicode escapes in JSX text or plain attributes in admin/src", () => {
    const forbidden = /\\u[0-9a-fA-F]{4}/;
    const hits: string[] = [];

    for (const file of tsxFiles(path.join(root, "admin/src"))) {
      const text = readFileSync(file, "utf8");
      const sourceFile = ts.createSourceFile(
        file,
        text,
        ts.ScriptTarget.Latest,
        true,
        ts.ScriptKind.TSX
      );

      const visit = (node: ts.Node) => {
        if (ts.isJsxText(node) && forbidden.test(node.getText(sourceFile))) {
          hits.push(`${path.relative(root, file)}: JSX text ${node.getText(sourceFile).trim()}`);
        }
        if (
          ts.isJsxAttribute(node) &&
          node.initializer &&
          ts.isStringLiteral(node.initializer) &&
          forbidden.test(node.initializer.getText(sourceFile))
        ) {
          hits.push(`${path.relative(root, file)}: JSX attribute ${node.getText(sourceFile)}`);
        }
        ts.forEachChild(node, visit);
      };

      visit(sourceFile);
    }

    expect(hits).toEqual([]);
  });
});