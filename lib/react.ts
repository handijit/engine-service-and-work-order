// The engine's screens, in the renderer (engine 3.0): the program's page on app-kit's
// `ProgramFrame` and page templates, its menu from the program's profile.
export type { ServiceRoute } from "./react/routes";
export { ServiceProgram } from "./react/program";
export type { Service } from "./react/kit";
export { ServiceProvider, useService } from "./react/kit";
/** Where a program's guided tours point at on the engine's screens: app-kit's, of the open tab alone. */
export type { TourTarget } from "@handijitcom/app-kit/react";
export { tourTargets } from "@handijitcom/app-kit/react";
