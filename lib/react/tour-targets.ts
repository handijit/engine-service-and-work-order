/**
 * The targets a program's guided tours point at on the engine's screens (TASARIM §11 "Rehber
 * turları"): a step's element found by what the user reads, never by an internal id. Every
 * program of the engine takes them from here (the second user of oto servis's own).
 */

/** A tour step's target: the element, or null while it is not on the screen. */
type TourTarget = () => Element | null;

/** An element's name: its label (an icon button's), else its visible text, spaces folded. */
const textOf = (element: Element): string =>
  (element.getAttribute("aria-label") ?? element.textContent ?? "")
    .replace(/\s+/g, " ")
    .trim();

/** The first element of `selector` whose visible text is `name` (the tour's own card left out). */
const named =
  (selector: string, name: string): TourTarget =>
  () =>
    [...document.querySelectorAll(selector)].find(
      (element) =>
        element.closest("[data-ui-tour]") === null && textOf(element) === name
    ) ?? null;

/** The targets of the engine's screens. */
const tourTargets = Object.freeze({
  /** A menu item by its name. */
  menu: (name: string): TourTarget => named("nav a, nav button", name),
  /** A screen's action by its name: in the top bar or on the page (a record's header, a list's ⋯). */
  action: (name: string): TourTarget =>
    named(".hd-shell-bar__end button, .hd-tpl button", name),
  /** A button anywhere on the page by its name. */
  button: (name: string): TourTarget => named("button", name),
  /** A tab by its name; the count after it ("Kalemler2") is left out. */
  tab:
    (name: string): TourTarget =>
    () =>
      [...document.querySelectorAll('[role="tab"]')].find((element) =>
        new RegExp(`^${name}\\d*$`, "u").test(textOf(element))
      ) ?? null,
  /**
   * A list's first row: its first cell, or the record's link in it, opens the record. A cell typed
   * in its place (a part's code) opens itself, so the first one that is not is taken.
   */
  firstRow: (): Element | null => {
    const cell =
      [...document.querySelectorAll('tbody tr[data-row-index="0"] td')].find(
        (each) => each.querySelector("[data-ui-cell-stop]") === null
      ) ?? null;
    return cell?.querySelector("button, a") ?? cell;
  },
  /** A list's first row, whole: what a step asking for a click on the row points at. */
  listRow: (): Element | null =>
    document.querySelector('tbody tr[data-row-index="0"]'),
  /** A record page's header: its name, its state and its balance. */
  recordHeader: ".hd-tpl--record > header",
  /** A record page's next step: the last button of its header ("Tamamla", "Fatura kes" …). */
  nextStep: (): Element | null =>
    [...document.querySelectorAll(".hd-tpl--record > header button")].at(-1) ??
    null,
  /** A list's search box by its placeholder. */
  search:
    (placeholder: string): TourTarget =>
    () =>
      document.querySelector(`input[placeholder="${placeholder}"]`),
  /** A column's heading by its name. */
  column: (name: string): TourTarget => named("th", name),
});

export type { TourTarget };
export { tourTargets };
