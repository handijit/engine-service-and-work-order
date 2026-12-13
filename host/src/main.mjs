import { fileURLToPath } from "node:url";

import { app, dialog } from "electron";

import { startServiceProgram } from "../../build/main.mjs";
import { HOST_MODULES } from "../../build/testing.mjs";
import { hostSubscription } from "./license.mjs";

const here = (path) => fileURLToPath(new URL(path, import.meta.url));
const PRODUCT = "engine-service-host";
const secrets = hostSubscription(PRODUCT);

/** The smoke test's check (HOST_SMOKE=1): the window, the bridge, the data process, then quit. */
const smoke = async (program) => {
  const window = program.context.getWindow();
  if (window.webContents.isLoading())
    await new Promise((resolve) =>
      window.webContents.once("did-finish-load", resolve)
    );
  const page = await window.webContents.executeJavaScript(
    `new Promise((resolve) => {
       const look = () => {
         const text = document.body.innerText;
         if (text.includes("Servis motoru host")) resolve({ bridge: typeof window.desktop?.invoke?.["service:layout"], text: text.slice(0, 200) });
         else setTimeout(look, 100);
       };
       look();
     })`
  );
  const company = await program.data.request({
    type: "op",
    channel: "shell.company.get",
  });
  const sample = await program.data.request({
    type: "op",
    channel: "sample.status",
  });
  console.log(
    `HOST_SMOKE_OK ${JSON.stringify({
      bridge: page.bridge,
      company: company.value?.name,
      sample: sample.value,
      subscription: program.subscription.getState().status,
      layout: program.layout().groups.map((group) => group.id),
    })}`
  );
  app.quit();
};

startServiceProgram({
  product: PRODUCT,
  identity: { name: "Servis motoru host", mark: "SM" },
  modules: HOST_MODULES,
  paths: {
    renderer: here("../out/renderer"),
    preload: here("../out/preload/preload.cjs"),
    dataProcess: here("./data.mjs"),
  },
  auth: {
    authorizeUrl: "http://127.0.0.1:9/authorize",
    tokenEndpoint: "http://127.0.0.1:9/token",
    secretStore: secrets.secretStore,
  },
  subscription: secrets,
})
  .then((program) => {
    if (program !== null && process.env.HOST_SMOKE === "1")
      return smoke(program);
    return undefined;
  })
  .catch((error) => {
    console.error("HOST_SMOKE_FAILED", error);
    dialog.showErrorBox("Servis motoru host açılamadı", String(error));
    app.exit(1);
  });
