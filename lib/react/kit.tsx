import { fieldError, ProgramRefusalError } from "@handijitcom/app-kit";
import type { ProgramBridge, ProgramClient } from "@handijitcom/app-kit";
import { DocumentPreview } from "@handijitcom/app-kit/react";
import {
  useDocumentActions,
  useFeatures,
  useLoad,
  useProgramClient,
} from "@handijitcom/app-kit/program-react";
import { termOf } from "@handijitcom/engine-service-and-work-order";
import type { ServiceProgramProfile } from "@handijitcom/engine-service-and-work-order";
import { toast } from "@handijitcom/ui";
import type { ReactElement, ReactNode } from "react";
import { createContext, useContext, useMemo, useState } from "react";

/** A failure in the user's words: a refusal says what to do, a fault never shows its text. */
const sayError = (error: unknown): string =>
  error instanceof ProgramRefusalError
    ? error.message
    : "İşlem yapılamadı. Yeniden deneyin.";

/** A printout the data process renders (`outputs:render`), shown in app-kit's `DocumentPreview`. */
type OutputItem = {
  readonly output: string;
  readonly record: string;
  readonly layout?: string;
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
  /** Shows a document as it prints (Yazdır, PDF kaydet, Kapat: app-kit's `DocumentPreview`). */
  readonly print: (item: OutputItem) => Promise<void>;
  /** Shows several documents one after the other (a receipt, then its label). */
  readonly printAll: (
    items: readonly OutputItem[],
    /** @deprecated Each document shows its own name. */
    names?: string
  ) => Promise<void>;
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
  const documentActions = useDocumentActions();
  // The documents to show, one after the other (a receipt and a label print on their own papers).
  const [queue, setQueue] = useState<
    readonly {
      title: string;
      html: string;
      widthMm: number;
      heightMm?: number;
    }[]
  >([]);
  const preview = queue[0] ?? null;
  const value = useMemo((): Service => {
    const term = termOf(profile.terms);
    const show = async (items: readonly OutputItem[]): Promise<void> => {
      for (const item of items) await showOne(item);
    };
    const showOne = async (item: OutputItem): Promise<void> => {
      try {
        const done = (await bridge.invoke("outputs:render", {
          items: [item],
        })) as {
          document: {
            html: string;
            title: string;
            widthMm: number;
            heightMm?: number;
          } | null;
          error: string | null;
        };
        if (done.document === null)
          toast.error(done.error ?? "Belge hazırlanamadı. Yeniden deneyin.");
        else {
          const shown = done.document;
          setQueue((current) => [...current, shown]);
        }
      } catch {
        toast.error("Belge hazırlanamadı. Yeniden deneyin.");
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
      print: (item) => show([item]),
      printAll: (items) => show(items),
      excel: async (item) => {
        try {
          const done = (await bridge.invoke("outputs:excel", item)) as {
            fileName: string | null;
            error: string | null;
          };
          if (done.error !== null) toast.error(done.error);
          else if (done.fileName !== null)
            toast.success(`${done.fileName} kaydedildi.`);
        } catch {
          toast.error("Dosya yazılamadı. Yeniden deneyin.");
        }
      },
    };
  }, [bridge, program, profile, features.enabled, features.isOn, features.set]);
  return (
    <ServiceContext.Provider value={value}>
      {children}
      {preview === null ? null : (
        <DocumentPreview
          isOpen
          onClose={() => setQueue((current) => current.slice(1))}
          title={preview.title}
          document={{
            html: preview.html,
            widthMm: preview.widthMm,
            ...(preview.heightMm === undefined
              ? {}
              : { heightMm: preview.heightMm }),
          }}
          fileName={preview.title}
          {...documentActions}
          testId="document-preview"
        />
      )}
    </ServiceContext.Provider>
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

export type { Load } from "@handijitcom/app-kit/program-react";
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
