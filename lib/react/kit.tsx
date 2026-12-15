import { fieldError, ProgramRefusalError } from "@handijitcom/app-kit";
import type { ProgramBridge, ProgramClient } from "@handijitcom/app-kit";
import {
  useFeatures,
  useLoad,
  useProgramClient,
} from "@handijitcom/app-kit/react";
import { termOf } from "@handijitcom/engine-service-and-work-order";
import type { ServiceProgramProfile } from "@handijitcom/engine-service-and-work-order";
import { toast } from "@handijitcom/ui";
import type { ReactElement, ReactNode } from "react";
import { createContext, useContext, useMemo } from "react";

/** A failure in the user's words: a refusal says what to do, a fault never shows its text. */
const sayError = (error: unknown): string =>
  error instanceof ProgramRefusalError
    ? error.message
    : "İşlem yapılamadı. Yeniden deneyin.";

/** A printout main renders (`outputs:print`, `outputs:pdf`). */
type OutputItem = {
  readonly output: string;
  readonly record: string;
  readonly params?: Readonly<Record<string, unknown>>;
};

/** What every screen reaches: the calls, the words, the profile and the features. */
type Service = {
  readonly bridge: ProgramBridge;
  readonly program: ProgramClient;
  /** An operation's value; a refusal throws `ProgramRefusalError`. */
  readonly call: <T>(channel: string, input?: unknown) => Promise<T>;
  /** A word of the engine as the sector says it ("İş emri", "Araç"). */
  readonly term: (key: string) => string;
  /** The same word inside a sentence ("iş emri", "aracı"). */
  readonly lower: (key: string) => string;
  readonly profile: ServiceProgramProfile;
  /** Whether an optional feature is on (Ayarlar > Özellikler). */
  readonly isOn: (feature: string) => boolean;
  readonly features: readonly string[];
  readonly setFeature: (feature: string, isOn: boolean) => Promise<void>;
  /** Prints a document on the default printer and says how it went. */
  readonly print: (item: OutputItem) => Promise<void>;
  /** Prints several documents and says how they went in one sentence ("Kabul fişi ve etiket"). */
  readonly printAll: (
    items: readonly OutputItem[],
    names: string
  ) => Promise<void>;
  /** Saves a document as a PDF file and says where. */
  readonly savePdf: (item: OutputItem) => Promise<void>;
  /** Writes a document's table to an Excel file and says where. */
  readonly excel: (item: OutputItem) => Promise<void>;
};

const ServiceContext = createContext<Service | null>(null);

/**
 * The engine's screens' context under app-kit's `ProgramFrame`: the program's client (its calls
 * throw `ProgramRefusalError`), the sector's words, the profile and the features.
 */
const ServiceProvider = ({
  bridge,
  profile,
  children,
}: {
  readonly bridge: ProgramBridge;
  readonly profile: ServiceProgramProfile;
  readonly children: ReactNode;
}): ReactElement => {
  const program = useProgramClient();
  const features = useFeatures();
  const value = useMemo((): Service => {
    const term = termOf(profile.terms);
    const output = async (
      channel: "outputs:print" | "outputs:pdf" | "outputs:excel",
      item: OutputItem
    ): Promise<void> => {
      try {
        const done = (await bridge.invoke(channel, item)) as {
          printed?: boolean;
          fileName?: string | null;
          error: string | null;
        };
        if (done.error !== null) toast.error(done.error);
        else if (channel === "outputs:print")
          toast.success("Yazıcıya gönderildi.");
        else if (typeof done.fileName === "string")
          toast.success(`${done.fileName} kaydedildi.`);
      } catch {
        toast.error(
          "Belge hazırlanamadı. Yazıcıyı denetleyip yeniden deneyin."
        );
      }
    };
    return {
      bridge,
      program,
      call: (channel, input) => program.run(channel, input),
      term,
      lower: (key) => term(key).toLocaleLowerCase("tr-TR"),
      profile,
      features: features.enabled,
      isOn: features.isOn,
      setFeature: features.set,
      print: (item) => output("outputs:print", item),
      printAll: async (items, names) => {
        let failed: string | null = null;
        for (const item of items) {
          try {
            const done = (await bridge.invoke("outputs:print", item)) as {
              error: string | null;
            };
            if (done.error !== null) failed = done.error;
          } catch {
            failed =
              "Belge hazırlanamadı. Yazıcıyı denetleyip yeniden deneyin.";
          }
        }
        if (failed === null) toast.success(`${names} yazıcıya gönderildi.`);
        else toast.error(failed);
      },
      savePdf: (item) => output("outputs:pdf", item),
      excel: (item) => output("outputs:excel", item),
    };
  }, [bridge, program, profile, features.enabled, features.isOn, features.set]);
  return (
    <ServiceContext.Provider value={value}>{children}</ServiceContext.Provider>
  );
};

/** The screens' context. */
const useService = (): Service => {
  const value = useContext(ServiceContext);
  if (value === null)
    throw new Error("useService: no ServiceProvider above this screen");
  return value;
};

/** Writes a setting over the version it has (read first). */
const saveSetting = async (
  call: Service["call"],
  key: string,
  value: unknown
): Promise<void> => {
  const settings = await call<
    Record<string, { value: unknown; version: number | null }>
  >("core.settings.get", { keys: [key] });
  const version = settings[key]?.version;
  await call("core.settings.save", {
    key,
    value,
    ...(version == null ? {} : { version }),
  });
};

/** Reads one setting's value (null when it has none). */
const readSetting = async <T,>(
  call: Service["call"],
  key: string
): Promise<T | null> => {
  const settings = await call<Record<string, { value: unknown }>>(
    "core.settings.get",
    { keys: [key] }
  );
  return (settings[key]?.value ?? null) as T | null;
};

/** A record list's page as `<record>:list` answers it. */
type Page<T> = { readonly rows: readonly T[]; readonly total: number };

/** Today on the company's wall clock (`YYYY-MM-DD`). */
const todayIso = (): string => {
  const now = new Date();
  const local = new Date(now.getTime() - now.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 10);
};

export type { Load } from "@handijitcom/app-kit/react";
export type { OutputItem, Page, Service };
export {
  fieldError,
  readSetting,
  saveSetting,
  sayError,
  ServiceProvider,
  ProgramRefusalError,
  todayIso,
  useLoad,
  useService,
};
