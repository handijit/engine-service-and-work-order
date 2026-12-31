import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";

import { DataTable } from "@handijitcom/ui";
import { textCell } from "@handijitcom/ui/table-cells";

import { tourTargets } from "../lib/react";

it("opens a list's first record by a cell that is not typed in", () => {
  type Row = { id: string; code: string; name: string };
  render(
    <DataTable<Row>
      label="Parçalar"
      rows={[{ id: "1", code: "ORN-P01", name: "Balata" }]}
      getRowKey={(row) => row.id}
      onRowActivate={() => undefined}
      columns={[
        {
          key: "code",
          label: "Kod",
          render: (row) => row.code,
          edit: textCell({ value: (row) => row.code, onSave: () => undefined }),
        },
        { key: "name", label: "Ad", render: (row) => row.name },
      ]}
    />
  );
  expect(tourTargets.firstRow()).toBe(
    screen.getByRole("cell", { name: "Balata" })
  );
});

it("points at the open tab's own, never at the same thing in a tab behind it", () => {
  const list = (id: string) => (
    <>
      <button type="button">Yazdır</button>
      <table>
        <tbody>
          <tr data-row-index="0">
            <td>{id}</td>
          </tr>
        </tbody>
      </table>
    </>
  );
  render(
    <>
      <div hidden>{list("behind")}</div>
      <div data-testid="shown">{list("open")}</div>
    </>
  );
  const shown = screen.getByTestId("shown");
  for (const target of [
    tourTargets.firstRow,
    tourTargets.listRow,
    tourTargets.button("Yazdır"),
  ])
    expect(shown.contains(target())).toBe(true);
});
