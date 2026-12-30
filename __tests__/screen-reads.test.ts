// A screen that asks for something the program does not know is refused every time, and a list that
// shows only what arrived stays empty without a word; a name an operation does not know is dropped
// and the answer is about something else. Every channel, name, filter and limit the screens write is
// held against the real ones.
import { readdirSync, readFileSync } from "node:fs";

import { SERVICE_RECORDS } from "@handijitcom/engine-service-and-work-order";
import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import ts from "typescript";
import { expect, test, vi } from "vitest";
import { z } from "zod";

import type * as operations from "../lib/sqlite/operation";
import { scanWatch } from "./support/scans";
import { SLOW } from "./support/world";

const { inputs } = vi.hoisted(() => ({ inputs: new Map<string, z.ZodType>() }));
vi.mock("../lib/sqlite/operation", async (original) => {
  const real = await original<typeof operations>();
  return {
    ...real,
    operationTable: (
      ...[world, module, specs]: Parameters<typeof real.operationTable>
    ) => {
      for (const [channel, { input }] of Object.entries(specs))
        inputs.set(channel, input);
      return real.operationTable(world, module, specs);
    },
  };
});

const UNKNOWN = Symbol("unknown");
const SCREENS = new URL("../lib/react/", import.meta.url);
/** What a screen's call says of itself, as far as it is written there. */
type Asked = {
  readonly at: string;
  readonly channel: string;
  /** The input's fields; `UNKNOWN` for a value not written there (an id in hand). */
  readonly fields: ReadonlyMap<string, unknown>;
  readonly filters: ReadonlyMap<string, unknown>;
};

const constantsOf = new WeakMap<ts.SourceFile, Map<string, ts.Expression[]>>();
/** The fields and filters of an input, its spreads and the constants of its file followed. */
const readInput = (file: ts.SourceFile, input: ts.Expression | undefined) => {
  const constants = constantsOf.get(file) ?? new Map<string, ts.Expression[]>();
  const collect = (node: ts.Node): void => {
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.initializer !== undefined
    )
      constants.set(node.name.text, [
        ...(constants.get(node.name.text) ?? []),
        node.initializer,
      ]);
    ts.forEachChild(node, collect);
  };
  if (!constantsOf.has(file)) collect(file);
  constantsOf.set(file, constants);
  const objectsOf = (
    node: ts.Expression | undefined
  ): ts.ObjectLiteralExpression[] => {
    if (node === undefined) return [];
    if (ts.isObjectLiteralExpression(node)) return [node];
    if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node))
      return objectsOf(node.expression);
    if (ts.isConditionalExpression(node))
      return [...objectsOf(node.whenTrue), ...objectsOf(node.whenFalse)];
    if (ts.isIdentifier(node))
      return (constants.get(node.text) ?? []).flatMap(objectsOf);
    return [];
  };
  const valueOf = (node: ts.Expression): unknown => {
    if (ts.isStringLiteral(node)) return node.text;
    if (ts.isNumericLiteral(node)) return Number(node.text.replaceAll("_", ""));
    if (node.kind === ts.SyntaxKind.TrueKeyword) return true;
    if (node.kind === ts.SyntaxKind.FalseKeyword) return false;
    if (ts.isAsExpression(node)) return valueOf(node.expression);
    if (ts.isConditionalExpression(node)) return valueOf(node.whenTrue);
    if (ts.isArrayLiteralExpression(node)) {
      const values = node.elements.map(valueOf);
      return values.includes(UNKNOWN) ? UNKNOWN : values;
    }
    if (ts.isIdentifier(node)) {
      const [only, ...others] = constants.get(node.text) ?? [];
      return only === undefined || others.length > 0 ? UNKNOWN : valueOf(only);
    }
    return UNKNOWN;
  };
  const fieldsOf = (
    node: ts.Expression | undefined
  ): [string, ts.Expression][] =>
    objectsOf(node).flatMap((object) =>
      object.properties.flatMap((property): [string, ts.Expression][] => {
        if (ts.isSpreadAssignment(property))
          return fieldsOf(property.expression);
        if (ts.isShorthandPropertyAssignment(property))
          return [[property.name.text, property.name]];
        return ts.isPropertyAssignment(property) &&
          (ts.isIdentifier(property.name) || ts.isStringLiteral(property.name))
          ? [[property.name.text, property.initializer]]
          : [];
      })
    );
  const fields = fieldsOf(input);
  return {
    fields: new Map(fields.map(([name, value]) => [name, valueOf(value)])),
    filters: new Map(
      fields
        .filter(([name]) => name === "filters")
        .flatMap(([, value]) => fieldsOf(value))
        .map(([name, value]) => [name, valueOf(value)])
    ),
  };
};

/** Every `call("channel", { ... })` and `useRows("channel", { ... })` of the screens. */
const asked = (): Asked[] =>
  (readdirSync(SCREENS, { recursive: true }) as string[])
    .filter((name) => /\.tsx?$/u.test(name))
    .flatMap((name) => {
      const file = ts.createSourceFile(
        name,
        readFileSync(new URL(name, SCREENS), "utf8"),
        ts.ScriptTarget.Latest,
        true,
        ts.ScriptKind.TSX
      );
      const found: Asked[] = [];
      const visit = (node: ts.Node): void => {
        if (ts.isCallExpression(node)) {
          const [first, second] = node.arguments;
          const channels =
            first === undefined
              ? []
              : ts.isConditionalExpression(first)
                ? [first.whenTrue, first.whenFalse]
                : [first];
          for (const channel of channels)
            if (
              ts.isStringLiteral(channel) &&
              /^[a-z][\w-]*(?:\.[\w-]+)+(?::\w+)?$/u.test(channel.text) &&
              /^(?:call|useRows|bridge\.call|invoke)$/u.test(
                node.expression.getText(file)
              )
            )
              found.push({
                at: `${name}:${file.getLineAndCharacterOfPosition(node.pos).line + 1}`,
                channel: channel.text,
                ...readInput(file, second),
              });
        }
        ts.forEachChild(node, visit);
      };
      visit(file);
      return found;
    });

/** The names an input's schema takes; null where it takes any. */
const namesOf = (schema: z.ZodType): ReadonlySet<string> | null => {
  const { def } = schema as unknown as {
    def: {
      type: string;
      shape?: Record<string, unknown>;
      innerType?: z.ZodType;
      in?: z.ZodType;
      options?: z.ZodType[];
    };
  };
  if (def.type === "object") return new Set(Object.keys(def.shape ?? {}));
  if (def.innerType !== undefined) return namesOf(def.innerType);
  if (def.in !== undefined) return namesOf(def.in);
  if (def.options !== undefined) {
    const each = def.options.map(namesOf);
    return each.includes(null)
      ? null
      : new Set(each.flatMap((names) => [...(names ?? [])]));
  }
  return null;
};

const written = (values: ReadonlyMap<string, unknown>) =>
  [...values].filter(([, value]) => value !== UNKNOWN);
/** Some row's id, for a filter that names one. */
const SOME = "0193a3c4-7e21-7a3b-9c4d-00000000a001";
/** Answered by the program's shell, before the engine opens a file. */
const SHELL = new Set(["core.earlierFile.open"]);
/** What engine-kit answers (`settingsOps`): its inputs are its own, so they are written here. */
const KIT = new Map<string, z.ZodType>([
  ["core.settings.get", z.object({ keys: z.array(z.string()) })],
]);

test(
  "every list the screens read takes the filters and the limit they send",
  () => {
    const world = createTestWorld();
    const lists = [
      ...asked().filter(({ channel }) => channel.endsWith(":list")),
      // What a form's reference offers is asked by the record's id, not by its channel.
      ...[
        ["employee", new Map([["active", true]])],
        ["resource", new Map([["status", ["in_service"]]])],
        ["product", new Map([["kind", ["service"]]])],
      ].map(([id, filters]) => ({
        at: "record-dialog.tsx",
        channel: `${SERVICE_RECORDS.find((each) => each.id === id)?.channel}:list`,
        fields: new Map<string, unknown>(),
        filters: filters as Map<string, unknown>,
      })),
    ];
    const refused = lists.filter(({ channel, fields, filters }) => {
      try {
        world.call(channel, {
          limit: 20,
          ...Object.fromEntries(
            written(fields).filter(([name]) => name === "limit")
          ),
          filters: Object.fromEntries(
            [...filters].map(([name, value]) => [
              name,
              value !== UNKNOWN
                ? value
                : // The days chosen on the screen.
                  name === "date"
                  ? { from: "2026-01-01" }
                  : [SOME],
            ])
          ),
        });
        return false;
      } catch {
        return true;
      }
    });
    world.close();
    expect(lists.length).toBeGreaterThanOrEqual(35);
    expect(refused.map(({ at, channel }) => `${at} ${channel}`)).toEqual([]);
  },
  SLOW
);

test(
  "every list the screens read by an operation of its own answers as they ask it",
  () => {
    const watch = scanWatch();
    const world = createTestWorld({ sector: watch.sector });
    const lists = asked().filter(
      ({ channel }) =>
        inputs.has(channel) &&
        namesOf(inputs.get(channel) as z.ZodType)?.has("limit") === true
    );
    const refused = lists.filter(({ channel, fields }) => {
      try {
        const input: Record<string, unknown> = {
          limit: 20,
          ...Object.fromEntries(
            [...fields].flatMap(([name, value]) =>
              value !== UNKNOWN
                ? [[name, value]]
                : // Some row's; what else is chosen on the screen is left out.
                  /^(?:id|account|object|owner|product|service)$/u.test(name)
                  ? [[name, SOME]]
                  : []
            )
          ),
        };
        // A tab chosen on the screen: any that the operation knows.
        for (const issue of (inputs.get(channel) as z.ZodType).safeParse(input)
          .error?.issues ?? [])
          if ("values" in issue) input[String(issue.path[0])] = issue.values[0];
        const answer = world.call(channel, input) as {
          ok?: boolean;
          code?: string;
        };
        // Nobody has that id; anything else is a list that does not open.
        return answer.ok === false && answer.code !== "NOT_FOUND";
      } catch {
        return true;
      }
    });
    world.close();
    // A list goes over its own records at most, never over them again for each of its rows.
    expect(
      watch
        .take()
        .filter(({ isPerRow }) => isPerRow)
        .map(({ table, sql }) => `${table}: ${sql}`)
    ).toEqual([]);
    expect(refused.map(({ at, channel }) => `${at} ${channel}`)).toEqual([]);
    // The lists that left the records' own for more columns are among them.
    const read = new Set(lists.map(({ channel }) => channel));
    for (const channel of [
      "party.accounts.view",
      "parts.supplier.list",
      "planning.appointments",
      "safekeeping.view.list",
      "workorder.view.list",
      "workorder.view.objects",
      "workorder.view.customers",
    ])
      expect(read).toContain(channel);
    expect(lists.length).toBeGreaterThanOrEqual(30);
  },
  SLOW
);

test(
  "every operation the screens call knows the names and the values they send",
  () => {
    const world = createTestWorld();
    expect(
      world.call("core.settings.get", { keys: ["shell.started"] })
    ).toMatchObject({
      ok: true,
    });
    world.close();
    const calls = asked().filter(
      ({ channel }) => !channel.includes(":") && !SHELL.has(channel)
    );
    const wrong = calls.flatMap(({ at, channel, fields }) => {
      const schema = inputs.get(channel) ?? KIT.get(channel);
      if (schema === undefined) return [`${at} ${channel}`];
      const names = namesOf(schema);
      const values = written(fields);
      const issues =
        schema.safeParse(Object.fromEntries(values)).error?.issues ?? [];
      return [
        ...[...fields.keys()].filter((name) => names?.has(name) === false),
        ...values
          .map(([name]) => name)
          .filter((name) => issues.some(({ path }) => path[0] === name)),
      ].map((name) => `${at} ${channel} ${name}`);
    });
    expect(calls.length).toBeGreaterThan(250);
    expect(wrong).toEqual([]);
  },
  SLOW
);
