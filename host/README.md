# Host shell

A thin Electron program over the engine with every module on (program-docs ORTAK.md section 18). It
uses the root's `node_modules` and the engine's `build/`, so run `npm run build` at the root
first. It is not in the npm package and not in `npm run verify`; its smoke test runs before an
engine release.

- `npm run start --prefix host`: the program, with a development data folder
  ("Servis motoru host (geliştirme)") and a license signed at start by a throwaway test key.
- `npm run test:smoke --prefix host`: spawns Electron, waits for the window, the data process
  and the bridge, then quits.

Electron's binary is needed once: `node node_modules/electron/install.js` at the root.
