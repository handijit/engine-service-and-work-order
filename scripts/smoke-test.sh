#!/bin/sh
# The gate measures the source; this measures the tarball a consumer installs. It packs the built
# package, installs the tarball into an empty project with its peers from npm, loads every entry
# by its published name as an ES module and as CommonJS, and runs real work through each: the
# engine's data process on a temporary file (an account, a vehicle found by its plate), the
# module catalog and the record client. Run it after `npm run build`. Network access is needed
# for the peers.
set -e

ROOT="$(pwd)"
TARBALL="$ROOT/$(npm pack --silent | tail -n 1)"
PEERS="$(node -p "Object.entries(require('./package.json').peerDependencies).map(([name, range]) => name + '@' + range).join(' ')")"

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"; rm -f "$TARBALL"' EXIT
cd "$WORK"
npm init -y >/dev/null
# As every program does (and this package itself): one app-kit, the one it names. domain-treasury 2 asks
# for app-kit 7 at most, though it works with 8.
npm pkg set 'overrides.@handijitcom/app-kit=$@handijitcom/app-kit'
# npm lists a peer's new version minutes before it serves its file (E404): wait for it, five times.
tries=0
# shellcheck disable=SC2086
until npm install --prefer-online --ignore-scripts --no-audit --no-fund --loglevel=error "$TARBALL" $PEERS 2>install.log; do
  cat install.log >&2
  tries=$((tries + 1))
  if [ "$tries" -ge 6 ] || ! grep -q "E404" install.log; then exit 1; fi
  sleep 60
done

cat > esm.mjs <<'JS'
import { assertModuleSet, SERVICE_RECORDS } from "@handijitcom/engine-service-and-work-order";
import { ServiceProgram } from "@handijitcom/engine-service-and-work-order/react";
import { SERVICE_MIGRATION_CHAIN } from "@handijitcom/engine-service-and-work-order/sqlite";
import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";

assertModuleSet(["core", "party", "attachments", "asset", "vehicle"]);
const world = createTestWorld();
try {
  const owner = world.call("party.account:save", { name: "Ayşe Yılmaz", kind: "individual" }).row;
  world.call("vehicle.profile:save", { plate: "34 abc 123", owner: owner.id });
  const [found] = world.call("asset.object.lookup", { code: "34ABC123" }).value;
  if (
    found.owner !== owner.id ||
    SERVICE_MIGRATION_CHAIN.at(-1).name !== "service" ||
    SERVICE_RECORDS.length !== 30 ||
    typeof ServiceProgram !== "function"
  )
    throw new Error("ESM: the entries are broken");
} finally {
  world.close();
}
// The Electron entries load only inside Electron: here they must resolve to their files.
for (const entry of ["main", "preload"])
  if (!import.meta.resolve(`@handijitcom/engine-service-and-work-order/${entry}`).endsWith(`/build/${entry}.mjs`))
    throw new Error(`ESM: the ${entry} entry does not resolve`);
console.log("@handijitcom/engine-service-and-work-order and its /sqlite, /react, /testing entries: ESM OK (/main, /preload resolve)");
JS

cat > cjs.cjs <<'JS'
const { moduleSetGaps } = require("@handijitcom/engine-service-and-work-order");
const { ServiceProgram } = require("@handijitcom/engine-service-and-work-order/react");
const { SERVICE_TABLES } = require("@handijitcom/engine-service-and-work-order/sqlite");
const { createTestWorld } = require("@handijitcom/engine-service-and-work-order/testing");

if (moduleSetGaps(["core", "vehicle"]).length !== 1 || !SERVICE_TABLES.some(({ name }) => name === "service_brand"))
  throw new Error("CJS: the pure or sqlite entry is broken");
if (typeof ServiceProgram !== "function") throw new Error("CJS: the react entry is broken");
const world = createTestWorld({ modules: ["core", "party", "attachments"] });
try {
  if (world.call("party.account:list", {}).total !== 0) throw new Error("CJS: the testing entry is broken");
} finally {
  world.close();
}
for (const entry of ["main", "preload"])
  if (!require.resolve(`@handijitcom/engine-service-and-work-order/${entry}`).endsWith(`/build/${entry}.cjs`))
    throw new Error(`CJS: the ${entry} entry does not resolve`);
console.log("@handijitcom/engine-service-and-work-order and its /sqlite, /react, /testing entries: CJS OK (/main, /preload resolve)");
JS

node esm.mjs
node cjs.cjs

# The one stylesheet: published, and every @import it makes resolves among the installed peers.
cat > styles.cjs <<'JS'
const { readFileSync } = require("node:fs");
const sheet = require.resolve("@handijitcom/engine-service-and-work-order/styles.css");
const imports = [...readFileSync(sheet, "utf8").matchAll(/@import\s+"([^"]+)";/g)].map((match) => match[1]);
if (imports.length === 0) throw new Error("styles.css imports nothing");
for (const specifier of imports) require.resolve(specifier);
console.log(`@handijitcom/engine-service-and-work-order/styles.css: ${imports.length} stylesheets resolve`);
JS
node styles.cjs
