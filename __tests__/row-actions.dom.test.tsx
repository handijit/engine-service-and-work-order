import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { ReadOnlyProvider } from "@handijitcom/app-kit/react";
import { DataTable } from "@handijitcom/ui";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import ts from "typescript";
import { afterEach, describe, expect, it, vi } from "vitest";

import { RowActions } from "../lib/react/row-parts";
import type { RowAction } from "../lib/react/row-parts";

const ROOT = resolve(import.meta.dirname, "../lib/react");

/** The table columns that draw more than two buttons of their own instead of `RowActions`. */
const crowded = (file: string, source: string): string[] => {
  const found: string[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isObjectLiteralExpression(node)) {
      const named = (name: string): ts.ObjectLiteralElementLike | undefined =>
        node.properties.find((each) => each.name?.getText() === name);
      const draws = named("render")?.getText() ?? "";
      if (
        named("key") !== undefined &&
        (draws.match(/<(?:Write|Message)?Button\b/g) ?? []).length > 2
      )
        found.push(`${file} ${named("key")?.getText() ?? ""}`);
    }
    ts.forEachChild(node, visit);
  };
  visit(
    ts.createSourceFile(
      file,
      source,
      ts.ScriptTarget.Latest,
      true,
      ts.ScriptKind.TSX
    )
  );
  return found;
};

const press = async (at: HTMLElement): Promise<void> => {
  await act(async () => {
    fireEvent.click(at);
    await Promise.resolve();
  });
};
const action = (label: string, isReading = false): RowAction => ({
  label,
  isReading,
  onPress: vi.fn(() => Promise.resolve()),
});
const show = (
  actions: readonly RowAction[],
  readOnly: { message: string; tooltip: string } | null = null
): (() => void) => {
  const opened = vi.fn();
  render(
    <ReadOnlyProvider notice={readOnly}>
      <DataTable
        label="Liste"
        rows={[{ id: "1" }]}
        getRowKey={(row) => row.id}
        onRowActivate={opened}
        columns={[
          {
            key: "actions",
            srLabel: "İşlemler",
            render: () => <RowActions of="34 ABC 1234" actions={actions} />,
          },
        ]}
      />
    </ReadOnlyProvider>
  );
  return opened;
};

afterEach(cleanup);

describe("a row's buttons", () => {
  it("are two, the others in ⋯, and none of them opens the row", async () => {
    const all = [action("Bir"), action("İki"), action("Üç"), action("Dört")];
    const opened = show(all);
    expect(
      screen.getAllByRole("button").map((each) => each.textContent)
    ).toEqual(["Bir", "İki", ""]);
    await press(screen.getByRole("button", { name: "İki" }));
    await press(
      screen.getByRole("button", { name: "Diğer işlemler, 34 ABC 1234" })
    );
    await press(screen.getByRole("menuitem", { name: "Dört" }));
    expect(
      all.map(({ onPress }) => vi.mocked(onPress).mock.calls.length)
    ).toEqual([0, 1, 0, 1]);
    expect(opened).not.toHaveBeenCalled();
  });

  it("have no ⋯ when two are enough", () => {
    show([action("Bir"), action("İki")]);
    expect(screen.getAllByRole("button")).toHaveLength(2);
  });

  it("say in ⋯ too why nothing is written in the read-only mode", async () => {
    show([action("Bir"), action("İki"), action("Üç"), action("Oku", true)], {
      message: "Salt okunur",
      tooltip: "Lisans gerekli",
    });
    await press(screen.getByRole("button", { name: /^Diğer işlemler/u }));
    const [write, read] = screen.getAllByRole("menuitem") as [
      HTMLElement,
      HTMLElement,
    ];
    expect(write.getAttribute("aria-disabled")).toBe("true");
    expect(write.textContent).toContain("Lisans gerekli");
    expect(read.getAttribute("aria-disabled")).not.toBe("true");
  });

  it("are never more than two in a table of the engine", () => {
    expect(
      readdirSync(ROOT, { recursive: true, encoding: "utf8" })
        .filter((file) => file.endsWith(".tsx"))
        .flatMap((file) =>
          crowded(file, readFileSync(join(ROOT, file), "utf8"))
        )
    ).toEqual([]);
    expect(
      crowded(
        "a.tsx",
        'const c = { key: "x", render: () => <><Button /><WriteButton /><MessageButton /></> };'
      )
    ).toEqual(['a.tsx key: "x"']);
  });
});
