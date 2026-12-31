import type { Period } from "@handijitcom/app-kit";
import {
  DEFAULT_TIME_ZONE,
  fieldError,
  ProgramRefusalError,
  todayIso,
} from "@handijitcom/app-kit";
import type { ProgramBridge, ProgramClient } from "@handijitcom/app-kit";
import { useNavigation } from "@handijitcom/app-kit/react";
import type { ListPageProps } from "@handijitcom/app-kit/react";
import type { Load } from "@handijitcom/app-kit/program-react";
import { useLoad, useProgramClient } from "@handijitcom/app-kit/program-react";
import {
  atHead,
  hasModule,
  NO_OBJECT_CODE,
  objectIdentity,
  termOf,
} from "@handijitcom/engine-service-and-work-order";
import type {
  ServiceModuleId,
  ServiceProgramProfile,
} from "@handijitcom/engine-service-and-work-order";
import {
  Button,
  DateField,
  Field,
  formatDate,
  formatPhone,
  Input,
  Modal,
  RecordLink,
  ScaledInput,
  toast,
  UIVariant,
} from "@handijitcom/ui";
import type { ComponentProps, ReactElement, ReactNode } from "react";
import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
} from "react";

import { QueuedPreview } from "./document-queue";
import type {
  OutputItem,
  QueuedDocument,
  ShownDocument,
} from "./document-queue";
import type { ServiceRoute } from "./routes";

/** A failure in the user's words: a refusal says what to do, a fault never shows its text. */
const sayError = (error: unknown): string =>
  error instanceof ProgramRefusalError
    ? error.message
    : "İşlem yapılamadı. Yeniden deneyin.";

/** What every screen reaches: the calls, the words, the profile and its modules. */
type Service = {
  readonly bridge: ProgramBridge;
  readonly program: ProgramClient;
  /** An operation's value; a refusal throws `ProgramRefusalError`. */
  readonly call: <T>(channel: string, input?: unknown) => Promise<T>;
  /**
   * As `call`, and asks what the data process asks ("Önceki gelişte 70.800 km. Yazdığınız 12 km. Doğru mu?"): on
   * yes the same input goes again with that answer, and so it does on a no the write has a word for
   * ("Hayır, yeni müşteri"). `undefined` when the user says no, or closes the question.
   */
  readonly ask: <T>(
    channel: string,
    input: Readonly<Record<string, unknown>>
  ) => Promise<T | undefined>;
  /** A word of the engine as the sector says it ("İş emri", "Araç"). */
  readonly term: (key: string) => string;
  /** The same word inside a sentence ("iş emri", "aracı"). */
  readonly lower: (key: string) => string;
  /** The word at the head of a sentence: `head("part.gen")` is "Parçanın". */
  readonly head: (key: string) => string;
  readonly profile: ServiceProgramProfile;
  /** Whether the program has a module (its profile's `modules`, fixed at build time). */
  readonly has: (module: ServiceModuleId) => boolean;
  /** Shows a document as it prints (Yazdır, PDF kaydet, Kapat: app-kit's `DocumentPreview`). */
  readonly print: (item: OutputItem) => Promise<void>;
  /** As `printAll`; whether every document opened (one that could not is said already). */
  readonly open: (items: readonly OutputItem[]) => Promise<boolean>;
  /** Shows several documents one after the other (a receipt, then its label). */
  readonly printAll: (
    items: readonly OutputItem[],
    /** @deprecated Each document shows its own name. */
    names?: string
  ) => Promise<void>;
  /** Writes a document's table to an Excel file and says where. */
  readonly excel: (item: OutputItem) => Promise<void>;
  /**
   * Shows a document the data process laid out itself (a part or shelf label of
   * `@handijitcom/barcode`, `parts.label.render`), in the same preview.
   */
  readonly show: (document: ShownDocument) => void;
};

/** The words that answer a refusal which is a question; undefined for one that is final. */
const answersOf = (
  error: unknown
): { readonly yes: string; readonly no: string | null } | undefined => {
  if (!(error instanceof ProgramRefusalError)) return undefined;
  const { accept, refuse } = error.details;
  return typeof accept === "string"
    ? { yes: accept, no: typeof refuse === "string" ? refuse : null }
    : undefined;
};

type QuestionWords = {
  readonly yes: string;
  readonly no: string;
  /** The label of the field a no goes back to, its value selected. */
  readonly field?: string;
  /** Yes is nearly always the answer: its button is the main one. */
  readonly isYesMain?: boolean;
};
/** What the two buttons of a question say, by the word that answers it. */
const ANSWERS: Readonly<Record<string, QuestionWords>> = {
  meter: { yes: "Evet, doğru", no: "Düzelt", field: "Kilometre" },
  over_debt: {
    yes: "Fazlasını da aldım",
    no: "Tutarı düzelt",
    field: "Tutar",
  },
  over_owed: {
    yes: "Fazlasını da ödedim",
    no: "Tutarı düzelt",
    field: "Tutar",
  },
  same_customer: {
    yes: "Evet, aynı kişi",
    no: "Hayır, yeni müşteri",
    isYesMain: true,
  },
  money_refunded: { yes: "Geri verdim", no: "Hesabında kalsın" },
  new_owner: {
    yes: "Evet, sahibi değişti",
    no: "Hayır, yalnız bu işi o verdi",
  },
  new_phone: { yes: "Evet, değiştir", no: "Hayır, eskisi kalsın" },
  past_day: { yes: "Evet, doğru", no: "Günü düzelt" },
  // Goes back to the box of the plate or the number, by the program's own label.
  part_of_code: { yes: "Evet, yine de", no: "Düzelt" },
  busy: { yes: "Yine de yaz", no: "Saati değiştir" },
  insufficient_balance: {
    yes: "Yine de yaz",
    no: "Tutarı düzelt",
    field: "Tutar",
  },
};
const YES_NO: QuestionWords = { yes: "Evet", no: "Hayır" };

/** Goes back to the last field on the screen with this label: what is typed there takes its place. */
const correct = (label: string): void => {
  const field = [...document.querySelectorAll("label")].findLast((each) =>
    each.textContent.startsWith(label)
  )?.control;
  if (!(field instanceof HTMLInputElement)) return;
  field.focus();
  field.select();
};

const ServiceContext = createContext<Service | null>(null);

/**
 * The engine's screens' context under app-kit's `ProgramFrame`: the program's client (its calls
 * throw `ProgramRefusalError`), the sector's words, the profile and its modules.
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
  // The documents to show, one after the other (a receipt and a label print on their own papers).
  const [queue, setQueue] = useState<readonly QueuedDocument[]>([]);
  const [preview] = queue;
  const asked = useRef(0);
  /** The question on the screen and who waits for its answer. */
  const [question, setQuestion] = useState<{
    readonly text: string;
    readonly words: QuestionWords;
    /** Null when it was closed without an answer. */
    readonly answer: (isYes: boolean | null) => void;
  } | null>(null);
  const enqueue = useCallback(
    (document: ShownDocument, item: OutputItem | null): void => {
      asked.current += 1;
      const queued = { id: asked.current, document, item };
      setQueue((current) => [...current, queued]);
    },
    []
  );
  /** A document as the data process draws it, or null once its problem is said. */
  const render = useCallback(
    async (item: OutputItem): Promise<ShownDocument | null> => {
      try {
        const done = (await bridge.invoke("outputs:render", {
          items: [item],
        })) as { document: ShownDocument | null; error: string | null };
        if (done.document === null)
          toast.error(done.error ?? "Belge hazırlanamadı. Yeniden deneyin.");
        return done.document;
      } catch {
        toast.error("Belge hazırlanamadı. Yeniden deneyin.");
        return null;
      }
    },
    [bridge]
  );
  const value = useMemo((): Service => {
    const term = termOf(profile.terms);
    const open = async (items: readonly OutputItem[]): Promise<boolean> => {
      let isOpen = true;
      for (const item of items) {
        const document = await render(item);
        if (document === null) isOpen = false;
        else enqueue(document, item);
      }
      return isOpen;
    };
    return {
      bridge,
      program,
      call: (channel, input) => program.run(channel, input),
      ask: async <T,>(
        channel: string,
        input: Readonly<Record<string, unknown>>
      ): Promise<T | undefined> => {
        const accept: string[] = [];
        for (;;)
          try {
            return await program.run<T>(channel, {
              ...input,
              ...(accept.length === 0 ? {} : { accept }),
            });
          } catch (error) {
            const words = answersOf(error);
            if (words === undefined || accept.includes(words.yes)) throw error;
            const isYes = await new Promise<boolean | null>((resolve) => {
              setQuestion({
                text: sayError(error),
                words: ANSWERS[words.yes] ?? YES_NO,
                answer: resolve,
              });
            });
            setQuestion(null);
            const word = isYes === true ? words.yes : words.no;
            if (isYes === null || word === null) {
              const field =
                words.yes === "part_of_code"
                  ? objectIdentity(profile).codeLabel
                  : ANSWERS[words.yes]?.field;
              // After the question has given the focus back.
              if (field !== undefined) setTimeout(() => correct(field), 50);
              return undefined;
            }
            accept.push(word);
          }
      },
      term,
      lower: (key) => term(key).toLocaleLowerCase("tr-TR"),
      head: (key) => atHead(term(key)),
      profile,
      has: (module) => hasModule(profile, module),
      open,
      print: async (item) => {
        await open([item]);
      },
      printAll: async (items) => {
        await open(items);
      },
      show: (document) => enqueue(document, null),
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
  }, [bridge, program, profile, render, enqueue]);
  const { words } = question ?? { words: YES_NO };
  const answer = (isYes: boolean | null): void => {
    question?.answer(isYes);
  };
  return (
    <ServiceContext.Provider value={value}>
      {children}
      {preview === undefined ? null : (
        <QueuedPreview
          // Each document its own: the next one starts afresh.
          key={preview.id}
          queued={preview}
          onClose={() => setQueue((current) => current.slice(1))}
          render={render}
          call={value.call}
        />
      )}
      {/* The button pressed without reading is the one that does no harm: "Düzelt", "Evet, aynı kişi". */}
      <Modal
        isOpen={question !== null}
        onClose={() => answer(null)}
        title={question?.text ?? ""}
        testId="question"
        footer={
          <>
            {/* The main one stands last, whichever of the two it is. */}
            {(words.isYesMain === true ? [false, true] : [true, false]).map(
              (isYes, index) => (
                <Button
                  key={String(isYes)}
                  type="button"
                  {...(index === 0
                    ? { variant: UIVariant.SECONDARY }
                    : { "data-ui-autofocus": true })}
                  onClick={() => answer(isYes)}
                >
                  {isYes ? words.yes : words.no}
                </Button>
              )
            )}
          </>
        }
      />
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

/** A word at a sentence's head: its first letter upper case the Turkish way ("onarıma" → "Onarıma"). */
const sentenceOf = (text: string): string =>
  `${text.charAt(0).toLocaleUpperCase("tr-TR")}${text.slice(1)}`;

const COMPANY_CLOCK = new Intl.DateTimeFormat("sv-SE", {
  timeZone: DEFAULT_TIME_ZONE,
  dateStyle: "short",
  timeStyle: "short",
});

/**
 * An instant on the company's wall clock (`YYYY-MM-DDTHH:MM`). As with `todayIso`, the computer's
 * own time zone plays no part: the data process works by the company's.
 */
const wallOf = (instant: number): string =>
  COMPANY_CLOCK.format(instant).replace(" ", "T");

/** A moment of the company's wall clock (`YYYY-MM-DDTHH:MM`) as an instant. */
const instantOf = (wall: string): number => {
  const asUtc = Date.parse(`${wall.slice(0, 16)}Z`);
  return 2 * asUtc - Date.parse(`${wallOf(asUtc)}Z`);
};

/** Minutes from one wall time (`2027-01-05T09:30`) to another. */
const minutesBetween = (from: string, to: string): number =>
  (Date.parse(`${to}Z`) - Date.parse(`${from}Z`)) / 60_000;

/** A moment of the company's wall clock as people read it: "26.12.2026 10:00". */
const wallText = (wall: string): string =>
  `${formatDate(wall.slice(0, 10))} ${wall.slice(11, 16)}`;

/**
 * Another record named on a screen (TASARIM §6, 7.1): its words as ui's `RecordLink` opening its
 * page; plain text when it has no page to open, "–" when there is nothing to name. That a device
 * has no number names nothing: it is said, never pressed.
 */
const Reference = ({
  text,
  onOpen,
}: {
  readonly text: string | null | undefined;
  readonly onOpen?: (() => void) | undefined;
}): ReactNode =>
  text === null || text === undefined || text === "" ? (
    "–"
  ) : onOpen === undefined || text === NO_OBJECT_CODE ? (
    text
  ) : (
    <RecordLink onOpen={onOpen}>{text}</RecordLink>
  );

/** A record page another record's name opens (TASARIM §6). */
type RecordView =
  | "customer"
  | "object"
  | "work-order"
  | "invoice"
  | "person"
  | "part"
  | "purchase-order"
  | "supplier"
  | "call"
  | "quote"
  | "contract"
  | "service"
  | "package"
  | "storage-item";

/**
 * `open(view, id)`: what opens that record's page, for a `Reference`; nothing without an id. In a
 * window it takes `onLeave`, which closes it first: a tab keeps its screen, and the window would
 * cover it when the user comes back.
 */
const useOpen = (
  onLeave?: () => void
): ((
  view: RecordView,
  id: string | null | undefined
) => (() => void) | undefined) => {
  const navigation = useNavigation<ServiceRoute>();
  return (view, id) =>
    id === null || id === undefined || id === ""
      ? undefined
      : () => {
          onLeave?.();
          navigation.navigate({ view, id });
        };
};

/**
 * A whole number the user types: "48.250" at rest, plain while typed (ui's
 * `ScaledInput` at scale 0), held as the text the screen already keeps ("48250"). For a quantity,
 * never a code: a code is an `Input`.
 */
const WholeNumberInput = ({
  value,
  onChange,
  unit,
  ...rest
}: Omit<
  ComponentProps<typeof ScaledInput>,
  "value" | "onChange" | "scaleDigits" | "suffix"
> & {
  value: string;
  onChange: (value: string) => void;
  /** After the number ("km"). */
  unit?: string;
}): ReactElement => {
  const digits = value.replace(/\./g, "");
  return (
    <ScaledInput
      {...rest}
      scaleDigits={0}
      value={/^\d+$/.test(digits) ? Number(digits) : null}
      onChange={(next) => onChange(next === null ? "" : String(next))}
      {...(unit === undefined ? {} : { suffix: unit })}
    />
  );
};

type TypedField = {
  readonly label: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly isRequired?: boolean;
  readonly error?: ComponentProps<typeof Field>["error"];
  readonly hint?: ComponentProps<typeof Field>["hint"];
};

/** A day in a form, up to `max` when it is given. */
const DayField = ({
  value,
  onChange,
  max,
  readOnly = false,
  ...field
}: TypedField & {
  readonly max?: string;
  /** Shown, not changed. */
  readonly readOnly?: boolean;
}): ReactElement => (
  <Field {...field}>
    {(props) => (
      <DateField
        {...props}
        {...(max === undefined ? {} : { max })}
        readOnly={readOnly}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
    )}
  </Field>
);

/** An amount, a rate or a quantity in a form, as typed. */
const DecimalField = ({
  value,
  onChange,
  ...field
}: TypedField): ReactElement => (
  <Field {...field}>
    {(props) => (
      <Input
        {...props}
        inputMode="decimal"
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
    )}
  </Field>
);

/** How many rows a list reads at first and at each "Daha fazla göster", and the most it shows. */
const LIST_STEP = 200;
const LIST_MAX = 1000;

/** What `useRows` answers: the load, its rows, how many there are and the line under the table. */
type Rows<Row, Answer> = Load<Answer> & {
  readonly rows: readonly Row[];
  readonly total: number;
  readonly foot: Pick<ListPageProps, "footer">;
};

/**
 * A page's list: its first rows, and more of them on asking. A list that is cut says so under its
 * table (`foot`, `ListPage`'s `footer`): never a silent end. `input` null reads nothing.
 */
const useRows = <Row, Answer extends Page<Row> = Page<Row>>(
  channel: string,
  input: Readonly<Record<string, unknown>> | null,
  keys: readonly unknown[] = []
): Rows<Row, Answer> => {
  const { call } = useService();
  // An empty search box asks nothing.
  const query = input?.search === "" ? { ...input, search: undefined } : input;
  const asked = JSON.stringify([channel, query]);
  const [grown, setGrown] = useState({ asked, limit: LIST_STEP });
  const limit = grown.asked === asked ? grown.limit : LIST_STEP;
  const load = useLoad(
    () =>
      query === null
        ? Promise.resolve({ rows: [] as Row[], total: 0 } as unknown as Answer)
        : call<Answer>(channel, { ...query, limit }),
    [asked, limit, ...keys]
  );
  const rows: readonly Row[] = load.data?.rows ?? [];
  const total = load.data?.total ?? 0;
  const isFull = rows.length >= LIST_MAX;
  return {
    ...load,
    // The rows on screen stay while more of them are read.
    isLoading: load.isLoading && limit === LIST_STEP,
    rows,
    total,
    foot:
      rows.length === 0 || rows.length >= total
        ? {}
        : {
            footer: {
              count: `${total.toLocaleString("tr-TR")} kayıttan ${rows.length.toLocaleString("tr-TR")} tanesi gösteriliyor.`,
              hint: isFull ? (
                "Ötekileri arama kutusundan bulun."
              ) : (
                <Button
                  type="button"
                  variant={UIVariant.SECONDARY}
                  onClick={() => setGrown({ asked, limit: limit + LIST_STEP })}
                >
                  Daha fazla göster
                </Button>
              ),
            },
          },
  };
};

export type { Load } from "@handijitcom/app-kit/program-react";
export type { OutputItem, Page, Service, ShownDocument };
/** What a table's cell answers of its save: null once it is kept, else why it was not. */
const saveCell = async (
  save: () => Promise<unknown>
): Promise<string | null> => {
  try {
    await save();
    return null;
  } catch (cause) {
    return sayError(cause);
  }
};

/**
 * Saves one cell of a record's table through the record's `:save`, then the table is read again.
 * The version the last save answered goes with the next one, which may leave before the reading.
 */
const useCellSave = (record: string, reload: () => void) => {
  const { call } = useService();
  const versions = useRef(new Map<string, number>());
  return (
    row: { readonly id: string; readonly version: number },
    fields: Readonly<Record<string, unknown>>
  ): Promise<string | null> =>
    saveCell(async () => {
      const known = versions.current;
      const saved = await call<{ readonly version: number }>(`${record}:save`, {
        id: row.id,
        version: Math.max(row.version, known.get(row.id) ?? 0),
        ...fields,
      });
      known.set(row.id, saved.version);
      reload();
    });
};

/** The days of a period as the server takes them; none for every day. */
const periodDays = ({
  from,
  to,
}: Period): Readonly<Record<string, string>> => ({
  ...(from === null ? {} : { from }),
  ...(to === null ? {} : { to }),
});
/** A screen whose route names its tab, without the tab: a list page, or a record's page. */
type TabbedScreen =
  | Omit<
      Extract<ServiceRoute, { readonly id: string; readonly tab?: string }>,
      "tab"
    >
  | {
      readonly view: Exclude<
        Extract<ServiceRoute, { readonly tab?: string }>,
        { readonly id: string }
      >["view"];
    };

/**
 * The tab of a page, kept in the route: Geri comes back to the one that was open. Shown at once; a
 * route that names another tab since (a link to the same page) opens that one.
 */
const usePageTab = (
  page: TabbedScreen,
  asked: string | undefined,
  first: string
): readonly [string, (tab: string) => void] => {
  const navigation = useNavigation<ServiceRoute>();
  const [shown, setShown] = useState({ asked, tab: asked ?? first });
  if (shown.asked !== asked) setShown({ asked, tab: asked ?? first });
  const show = (tab: string): void => {
    setShown({ asked, tab });
    navigation.replace({ ...page, tab } as ServiceRoute);
  };
  return [shown.tab, show];
};

/**
 * Puts a list back as it opens (its search, its marks) when its page is asked for something else:
 * another tab, a figure of the bar. Before it is drawn, so nothing is read with the old search.
 */
const useListReset = (asked: string, reset: () => void): void => {
  const [seen, setSeen] = useState(asked);
  if (seen === asked) return;
  setSeen(asked);
  reset();
};

/** Whether a period leaves some days out. */
const isNarrowed = ({ from, to }: Period): boolean =>
  from !== null || to !== null;

/**
 * A customer's phone typed in a table of other records (a call list): written on the customer's
 * card, unless it was changed there since the table was read.
 */
const usePhoneSave = (reload: () => void) => {
  const { call } = useService();
  return async (
    account: string,
    shown: string | null,
    phone: string
  ): Promise<string | null> => {
    try {
      const card = await call<{
        readonly version: number;
        readonly phone: string | null;
      }>("party.account:get", account);
      if (formatPhone(card.phone ?? "") !== formatPhone(shown ?? "")) {
        reload();
        return "Bu telefon başka yerde değişti; yenisi gösteriliyor.";
      }
      await call("party.account:save", {
        id: account,
        version: card.version,
        phone: phone === "" ? null : phone,
      });
      reload();
      return null;
    } catch (cause) {
      return sayError(cause);
    }
  };
};

export {
  DayField,
  DecimalField,
  fieldError,
  WholeNumberInput,
  readSetting,
  Reference,
  saveCell,
  sayError,
  sentenceOf,
  ServiceProvider,
  ProgramRefusalError,
  instantOf,
  isNarrowed,
  periodDays,
  todayIso,
  wallOf,
  minutesBetween,
  wallText,
  useCellSave,
  useLoad,
  useOpen,
  useListReset,
  usePageTab,
  usePhoneSave,
  useRows,
  useService,
};
