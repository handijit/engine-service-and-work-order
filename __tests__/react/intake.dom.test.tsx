import { fireEvent, render, screen, within } from "@testing-library/react";
import { Intake } from "@handijitcom/engine-service-and-work-order/react";
import type { ServiceBridge } from "@handijitcom/engine-service-and-work-order/react";
import type * as UiModuleTypes from "@handijitcom/ui";
import { describe, expect, it, vi } from "vitest";

type UiModule = typeof UiModuleTypes;

const WAIT = { timeout: 5_000 };

/** What the signature pad hands over next (a drawn signature or an empty pad). */
const pad = vi.hoisted((): { blob: Blob | null } => ({ blob: null }));

vi.mock("@handijitcom/ui", async (importOriginal) => {
  const actual = await importOriginal<UiModule>();
  const { forwardRef, useImperativeHandle } = await import("react");
  return {
    ...actual,
    // jsdom draws no canvas: the pad answers what the test put in `pad`.
    SignaturePad: forwardRef((_props: object, ref) => {
      useImperativeHandle(ref, () => ({ toBlob: async () => pad.blob }));
      return <span>imza alanı</span>;
    }),
  };
});

type Op = (input: Record<string, unknown>) => unknown;
const ok = (value: unknown) => ({ ok: true, value });
const no = (
  message: string,
  fields?: { field: string; message: string }[]
) => ({ ok: false, message, ...(fields === undefined ? {} : { fields }) });

/** main's bridge: the data process's operations by name, main's own channels beside them. */
const bridgeOf = (
  ops: Record<string, Op>,
  main: Record<string, (input: Record<string, unknown>) => unknown> = {}
) => {
  const invoke = vi.fn(async (channel: string, input?: unknown) => {
    if (channel === "service:invoke") {
      const { channel: op, input: payload } = input as {
        channel: string;
        input: Record<string, unknown>;
      };
      return (ops[op] ?? (() => no(`yok: ${op}`)))(payload);
    }
    return (main[channel] ?? (() => ({ printed: true, error: null })))(
      input as Record<string, unknown>
    );
  });
  return { invoke } satisfies ServiceBridge;
};

/** A field by the start of its visible label (a required one ends in its mark). */
const field = (label: string) =>
  screen.getByLabelText(new RegExp(`^${label}\\s*(\\*\\s*)?(\\(zorunlu\\))?$`));
const type = (label: string, value: string) =>
  fireEvent.change(field(label), { target: { value } });
const click = (text: string) => fireEvent.click(screen.getByText(text));
const choose = async (label: string, option: string) => {
  fireEvent.click(field(label));
  fireEvent.click(await screen.findByRole("option", { name: option }, WAIT));
};
const next = () => click("İleri");

/** The intake form of the sector (oto servis's, its five kinds of field and a photo). */
const FORM = {
  template: "f1",
  name: "Araç kabul formu",
  fields: [
    {
      code: "fuel",
      label: "Yakıt seviyesi",
      section: "Kabul",
      help: "",
      required: false,
      kind: "choice",
      options: [
        { code: "half", label: "1/2" },
        { code: "full", label: "Dolu" },
      ],
    },
    {
      code: "warning_lights",
      label: "Uyarı lambası yanıyor",
      section: "Ön kontrol",
      help: "Gösterge paneline bakın.",
      required: true,
      kind: "yes_no",
    },
    {
      code: "damage",
      label: "Kaportada hasar var",
      section: "Ön kontrol",
      help: "",
      required: false,
      kind: "yes_no",
      normalAnswer: false,
    },
    {
      code: "tread",
      label: "Diş derinliği",
      section: "Ön kontrol",
      help: "",
      required: false,
      kind: "measurement",
      unit: "mm",
    },
    {
      code: "oil",
      label: "Yağ seviyesi",
      section: "",
      help: "",
      required: false,
      kind: "number",
    },
    {
      code: "score",
      label: "Temizlik",
      section: "",
      help: "",
      required: false,
      kind: "scale",
    },
    {
      code: "note",
      label: "Not",
      section: "",
      help: "",
      required: false,
      kind: "text",
      multiline: true,
    },
    {
      code: "valuables",
      label: "Değerli eşya",
      section: "",
      help: "",
      required: false,
      kind: "text",
    },
    {
      code: "photo",
      label: "Fotoğraf",
      section: "",
      help: "",
      required: false,
      kind: "photo",
    },
  ],
};

describe("the intake and the delivery (audit E07, E08, E09, E17, E29)", () => {
  it("registers an unknown plate, fills the type's form, adds the photos, signs and prints", async () => {
    let known = false;
    const finishes: Record<string, unknown>[] = [];
    const picks: unknown[][] = [];
    const bridge = bridgeOf(
      {
        "workorder.type:list": () => ({
          rows: [{ id: "t1", name: "Bakım", code: "BAKIM" }],
          total: 1,
        }),
        "core.settings.get": () =>
          ok({
            "intake.angles": {
              value: [
                { code: "front", label: "Ön" },
                { code: "rear", label: "Arka" },
                { code: "left", label: "Sol" },
                { code: "right", label: "Sağ" },
              ],
            },
          }),
        "forms.template.match": (input) =>
          input.workOrderType === "BAKIM" ? ok(FORM) : ok(null),
        "intake.start": () =>
          ok({
            objects: known
              ? [
                  {
                    object: {
                      id: "o1",
                      code: "34 ABC 123",
                      name: "Fiat Egea",
                      owner: "a1",
                    },
                    ownerName: "Ahmet Demir",
                    deferred: [{}],
                    openWorkOrders: [],
                  },
                ]
              : [],
          }),
        "party.caller.lookup": (input) =>
          input.phone === "0532"
            ? no("Telefon okunamadı.", [
                { field: "phone", message: "Telefon okunamadı." },
              ])
            : ok([{ name: "Ahmet Demir" }, { account: "a1" }]),
        "vehicle.profile:save": (input) => {
          known = true;
          return { ok: true, row: { id: "v1", object: "o1", ...input } };
        },
        "intake.finish": (input) => {
          finishes.push(input);
          return input.meter === 7
            ? no("Kilometre geri gidemez.", [
                { field: "meter", message: "Önceki okumadan küçük." },
                { field: "value", message: "İkinci kez söylenmez." },
                { field: "elsewhere", message: "Bu ekranda alanı yok." },
              ])
            : input.meter === 8
              ? no("Kabul şimdi açılamadı.")
              : ok({
                  workOrder: { id: "w1", code: "IE000001" },
                  prints: [
                    { output: "intake-receipt", record: "w1" },
                    {
                      output: "label",
                      record: "w1",
                      params: { kind: "workOrder" },
                    },
                    { output: "safekeeping-receipt", record: "s1" },
                    { output: "other", record: "w1" },
                  ],
                });
        },
      },
      {
        "attachments:add": (input) =>
          input.angle === "front"
            ? {
                outcomes: [{ status: "added", document: { id: "d1" } }],
              }
            : input.angle === "rear"
              ? {
                  outcomes: [
                    {
                      status: "rejected",
                      message: "Bu dosya türü eklenemez.",
                    },
                  ],
                }
              : input.angle === "left"
                ? // Nothing chosen first; then the front's file again, then a file kept before.
                  { outcomes: picks.shift() ?? [] }
                : Promise.reject(
                    new Error(
                      "Error invoking remote method 'attachments:add': Error: An object could not be cloned."
                    )
                  ),
        "attachments:preview": () => ({
          image: "data:image/png;base64,AA==",
          thumbnail: null,
          error: null,
        }),
        "intake:signature": (input) =>
          input.signer === "Hata"
            ? { error: "İmza kaydedilemedi." }
            : input.signer === "Kopuk"
              ? Promise.reject(new Error("Error invoking remote method"))
              : { error: null },
        "outputs:print": (input) =>
          input.output === "intake-receipt"
            ? { printed: true, error: null }
            : input.output === "label"
              ? { printed: false, error: "Yazıcı yok." }
              : input.output === "safekeeping-receipt"
                ? { printed: false, error: null }
                : Promise.reject(
                    new Error(
                      "Error invoking remote method 'outputs:print': Error: An object could not be cloned."
                    )
                  ),
      }
    );
    const opened = vi.fn();
    picks.push(
      [],
      [{ status: "existing", document: { id: "d1" } }],
      [{ status: "existing", document: { id: "d0" } }]
    );
    render(
      <Intake bridge={bridge} modules={["vehicle"]} onOpenWorkOrder={opened} />
    );
    // The identity: an empty box is marked under it.
    next();
    expect(
      (await screen.findAllByText("Plaka yazın ya da okutun.", {}, WAIT)).length
    ).toBeGreaterThan(0);
    type("Plaka", "34 abc 123");
    next();
    // Not an error (audit N15): the step stays and says so above the new fields.
    const unknownNote = await screen.findByTestId("intake-unknown", {}, WAIT);
    expect(unknownNote.textContent).toMatch(
      /kayıtlı nesne yok\. Aşağıdaki alanlarla kaydedin/
    );
    expect(unknownNote.className).toMatch(/info/);
    expect(screen.queryByLabelText(/^Şikâyet/)).toBeNull();
    const fresh = screen.getByTestId("intake-new");
    expect(within(fresh).getByText("Yeni nesne ve müşteri")).toBeTruthy();
    next();
    expect(
      (
        await screen.findAllByText(
          "Müşterinin adını ya da telefonunu yazın.",
          {},
          WAIT
        )
      ).length
    ).toBeGreaterThan(0);
    type("Marka", "Fiat");
    type("Model", "Egea");
    type("Müşterinin telefonu", "0532");
    next();
    expect(
      (await screen.findAllByText("Telefon okunamadı.", {}, WAIT)).length
    ).toBeGreaterThan(1);
    type("Müşterinin telefonu", "0532 111 22 33");
    next();
    // Registered on the phone's account, then found: the intake step names whose it is (N28).
    await screen.findByLabelText(/^Şikâyet/, {}, WAIT);
    expect(screen.getByTestId("intake-object").textContent).toContain(
      "34 ABC 123 · Fiat Egea · Ahmet Demir"
    );
    expect(bridge.invoke).toHaveBeenCalledWith("service:invoke", {
      channel: "vehicle.profile:save",
      input: { plate: "34 abc 123", make: "Fiat", model: "Egea", owner: "a1" },
    });
    click("Geri");
    expect(
      within(await screen.findByTestId("intake-found", {}, WAIT)).getByText(
        "34 ABC 123"
      )
    ).toBeTruthy();
    next();

    // The intake: the type is required, the meter digits; the type's form under them.
    await screen.findByLabelText(/^Şikâyet/, {}, WAIT);
    expect(screen.queryByTestId("form-answers")).toBeNull();
    type("Kilometre", "12a");
    next();
    expect(
      (await screen.findAllByText("İş emri türü seçin.", {}, WAIT)).length
    ).toBeGreaterThan(0);
    expect(screen.getByText("Yalnız rakam yazın (ör. 48250).")).toBeTruthy();
    await choose("İş emri türü", "Bakım");
    const form = await screen.findByTestId("form-answers", {}, WAIT);
    expect(within(form).getByText("Ön kontrol")).toBeTruthy();
    expect(within(form).queryByText("Fotoğraf")).toBeNull();
    expect(within(form).getByText("Gösterge paneline bakın.")).toBeTruthy();
    // A question not answered shows its normal answer, the one the data process records and the
    // receipt prints (audit N01); one without a normal answer waits for a pick.
    expect(field("Kaportada hasar var").textContent).toContain("Hayır");
    expect(field("Uyarı lambası yanıyor").textContent).toContain("Seçin");
    await choose("Yakıt seviyesi", "1/2");
    await choose("Uyarı lambası yanıyor", "Evet");
    await choose("Uyarı lambası yanıyor", "Hayır");
    type("Diş derinliği \\(mm\\)", "3,5");
    type("Diş derinliği \\(mm\\)", "x");
    type("Diş derinliği \\(mm\\)", "4,25");
    expect((field("Diş derinliği \\(mm\\)") as HTMLInputElement).value).toBe(
      "4,25"
    );
    type("Yağ seviyesi", "2");
    type("Temizlik", "4");
    type("Temizlik", "");
    type("Temizlik", "5");
    type("Not", "Arka koltukta çocuk koltuğu");
    type("Değerli eşya", "Yok");
    type("Değerli eşya", "");
    type("Şikâyet", "Frenden ses");
    type("Kilometre", "7");
    next();
    expect(
      await screen.findByText("Önceki okumadan küçük.", {}, WAIT)
    ).toBeTruthy();
    type("Kilometre", "8");
    next();
    expect(
      await screen.findByText("Kabul şimdi açılamadı.", {}, WAIT)
    ).toBeTruthy();
    expect(screen.queryByText("Önceki okumadan küçük.")).toBeNull();
    type("Kilometre", "48.250");
    next();
    await screen.findByLabelText("Açı fotoğrafları", {}, WAIT);
    expect(finishes.at(-1)).toEqual({
      object: "o1",
      type: "t1",
      complaint: "Frenden ses",
      meter: 48_250,
      form: {
        template: "f1",
        values: {
          fuel: "half",
          warning_lights: false,
          tread: 42_500,
          oil: 20_000,
          score: 5,
          note: "Arka koltukta çocuk koltuğu",
        },
      },
    });

    // The photos: an added one shows, a refused one says why, a failure says it in Turkish.
    const card = (angle: string) => screen.getByTestId(`intake-photo-${angle}`);
    for (const angle of ["front", "rear", "left", "right"])
      fireEvent.click(within(card(angle)).getByText("Fotoğraf ekle"));
    expect(
      await within(card("front")).findByAltText("Ön fotoğrafı", {}, WAIT)
    ).toBeTruthy();
    expect(within(card("front")).getByText("Eklendi")).toBeTruthy();
    expect(within(card("front")).getByText("Değiştir")).toBeTruthy();
    expect(
      await within(card("rear")).findByText(
        "Bu dosya türü eklenemez.",
        {},
        WAIT
      )
    ).toBeTruthy();
    expect(within(card("left")).getByText("Eksik")).toBeTruthy();
    expect(
      await within(card("right")).findByText(/^Fotoğraf eklenemedi\./, {}, WAIT)
    ).toBeTruthy();
    expect(screen.queryByText(/Error invoking/)).toBeNull();
    // The same file for another angle stays the first angle's (audit N16).
    fireEvent.click(within(card("left")).getByText("Fotoğraf ekle"));
    expect(
      await within(card("left")).findByText(
        "Bu fotoğraf Ön açısına eklendi; bu açı için başka bir fotoğraf seçin.",
        {},
        WAIT
      )
    ).toBeTruthy();
    expect(within(card("left")).getByText("Eksik")).toBeTruthy();
    fireEvent.click(within(card("left")).getByText("Fotoğraf ekle"));
    expect(
      await within(card("left")).findByText(
        "Bu fotoğraf zaten eklendi; bu açı için başka bir fotoğraf seçin.",
        {},
        WAIT
      )
    ).toBeTruthy();

    // Back and on: the order is made once.
    click("Geri");
    await screen.findByLabelText(/^Şikâyet/, {}, WAIT);
    next();
    await screen.findByLabelText("Açı fotoğrafları", {}, WAIT);
    expect(finishes.filter((input) => input.meter === 48_250)).toHaveLength(1);
    next();

    // The signature: a drawn one needs its signer; main's refusal is shown.
    await screen.findByText("imza alanı", {}, WAIT);
    pad.blob = new Blob([new Uint8Array([1, 2])], { type: "image/png" });
    next();
    expect(
      (await screen.findAllByText("İmzalayanın adını yazın.", {}, WAIT)).length
    ).toBeGreaterThan(0);
    type("İmzalayan", "Hata");
    next();
    expect(
      await screen.findByText("İmza kaydedilemedi.", {}, WAIT)
    ).toBeTruthy();
    type("İmzalayan", "Kopuk");
    next();
    expect(
      await screen.findByText(/^İmza kaydedilemedi\. /, {}, WAIT)
    ).toBeTruthy();
    type("İmzalayan", "Ahmet Demir");
    next();

    // The slips: printed, refused and failed each said, the failure in Turkish (E17).
    fireEvent.click(await screen.findByText("Kabul fişini yazdır", {}, WAIT));
    expect(
      await screen.findByText("Kabul fişi: yazıcıya gönderildi.", {}, WAIT)
    ).toBeTruthy();
    click("Etiketi yazdır");
    expect(
      await screen.findByText("Etiket basılamadı: Yazıcı yok.", {}, WAIT)
    ).toBeTruthy();
    click("Emanet fişini yazdır");
    expect(
      await screen.findByText(
        "Emanet fişi basılamadı: yazıcı yanıt vermedi.",
        {},
        WAIT
      )
    ).toBeTruthy();
    click("other");
    expect(
      await screen.findByText(/^other basılamadı\./, {}, WAIT)
    ).toBeTruthy();
    expect(screen.queryByText(/Error invoking/)).toBeNull();
    click("İş emri IE000001 aç");
    expect(opened).toHaveBeenCalledWith("w1");
    click("Geri");
    pad.blob = null;
    next();
    fireEvent.click(await screen.findByText("Bitir", {}, WAIT));
    expect(await screen.findByText("Kabul tamamlandı.", {}, WAIT)).toBeTruthy();
    expect((field("Plaka") as HTMLInputElement).value).toBe("");
  }, 30_000);

  it("registers an object of a picked type, says a refusal under its field, names a customer by the phone", async () => {
    const registered = new Set<string>();
    let refused = false;
    let lookups = 0;
    const bridge = bridgeOf({
      "workorder.type:list": () => ({
        rows: [{ id: "t2", name: "Arıza", code: "ARIZA" }],
        total: 1,
      }),
      "core.settings.get": () => ok({ "intake.angles": { value: [] } }),
      "forms.template.match": () => no("Form okunamadı."),
      "intake.finish": () =>
        ok({ workOrder: { id: "w2", code: "IE000002" }, prints: [] }),
      "intake.start": (input) =>
        input.code === "?"
          ? no("Kimlik okunamadı.", [
              { field: "code", message: "Harf ya da rakam yazın." },
            ])
          : ok({
              objects: registered.has(String(input.code))
                ? [
                    {
                      object: {
                        id: "o2",
                        code: String(input.code),
                        name: null,
                        owner: null,
                      },
                      deferred: [],
                      openWorkOrders: [],
                    },
                  ]
                : [],
            }),
      "asset.type:list": () => ({
        rows: [{ id: "k1", name: "Kombi" }],
        total: 1,
      }),
      "party.caller.lookup": () => {
        lookups += 1;
        return lookups === 1
          ? Promise.reject(
              new Error(
                "Error invoking remote method 'service:invoke': Error: the handler failed"
              )
            )
          : ok([]);
      },
      "party.account:save": (input) => ({
        ok: true,
        row: { id: "a9", ...input },
      }),
      "asset.object:save": (input) => {
        if (!refused) {
          refused = true;
          return no("Bu kimlik başka bir kayıtta.", [
            { field: "code", message: "Bu seri no kullanılıyor." },
          ]);
        }
        registered.add(String(input.code));
        return { ok: true, row: { id: "o2" } };
      },
    });
    render(<Intake bridge={bridge} />);
    type("Seri no, IMEI ya da kimlik no", "?");
    next();
    expect(
      await screen.findByText("Harf ya da rakam yazın.", {}, WAIT)
    ).toBeTruthy();
    type("Seri no, IMEI ya da kimlik no", "SN-1");
    next();
    await screen.findByTestId("intake-new", {}, WAIT);
    type("Müşterinin adı", "Ayşe Kaya");
    next();
    expect(
      (await screen.findAllByText("Nesne türü seçin.", {}, WAIT)).length
    ).toBeGreaterThan(0);
    await choose("Nesne türü", "Kombi");
    type("Ad", "Salon kombisi");
    next();
    expect(
      await screen.findByText("Bu seri no kullanılıyor.", {}, WAIT)
    ).toBeTruthy();
    next();
    expect(await screen.findByLabelText(/^Sayaç/, {}, WAIT)).toBeTruthy();
    click("Geri");
    expect(await screen.findByTestId("intake-found", {}, WAIT)).toBeTruthy();
    expect(screen.getByText(/^Nesne · 0 ertelenen iş/)).toBeTruthy();
    expect(bridge.invoke).toHaveBeenCalledWith("service:invoke", {
      channel: "party.account:save",
      input: { name: "Ayşe Kaya", kind: "individual" },
    });
    expect(bridge.invoke).toHaveBeenCalledWith("service:invoke", {
      channel: "asset.object:save",
      input: {
        type: "k1",
        code: "SN-1",
        name: "Salon kombisi",
        status: "active",
        owner: "a9",
      },
    });
    // Another one: the phone alone names its new customer (none has it yet).
    type("Seri no, IMEI ya da kimlik no", "SN-2");
    next();
    await screen.findByTestId("intake-new", {}, WAIT);
    type("Müşterinin adı", "");
    type("Müşterinin telefonu", "0532 111 22 33");
    next();
    // A failure that is no sentence for the user is said in Turkish.
    expect(
      await screen.findByText(/^İşlem tamamlanamadı/, {}, WAIT)
    ).toBeTruthy();
    expect(screen.queryByText(/handler failed/)).toBeNull();
    next();
    await screen.findByLabelText(/^Sayaç/, {}, WAIT);
    expect(bridge.invoke).toHaveBeenCalledWith("service:invoke", {
      channel: "party.account:save",
      input: {
        name: "0532 111 22 33",
        kind: "individual",
        phone: "0532 111 22 33",
      },
    });
    // Nothing else asked: the order opens without a complaint, a meter or a form.
    await choose("İş emri türü", "Arıza");
    next();
    await screen.findByLabelText("Açı fotoğrafları", {}, WAIT);
    expect(bridge.invoke).toHaveBeenCalledWith("service:invoke", {
      channel: "intake.finish",
      input: { object: "o2", type: "t2" },
    });
    next();
    await screen.findByText("imza alanı", {}, WAIT);
    next();
    expect(await screen.findByText("Bitir", {}, WAIT)).toBeTruthy();
    expect(screen.queryByText(/ aç$/)).toBeNull();
  });

  it("delivers by the number and the scanned label, shows whose it is, says each problem where it is", async () => {
    let order: unknown = null;
    let status = "closed";
    let findRefused = true;
    const bridge = bridgeOf(
      {
        "workorder.type:list": () => ({ rows: [], total: 0 }),
        "core.settings.get": () => ok({ "intake.angles": { value: [] } }),
        "forms.template.match": () => ok(null),
        "intake.delivery.find": () =>
          order === null && findRefused ? no("Liste okunamadı.") : ok(order),
        "intake.delivery.complete": (input) =>
          input.scan === "YANLIS"
            ? no("Okutulan etiket bu iş emrinin değil.", [
                { field: "scan", message: "Yanlış etiket." },
              ])
            : ok({
                status,
                prints: [
                  { output: "delivery-receipt", record: "w1" },
                  ...(input.payment === undefined
                    ? [{ output: "other", record: "w1" }]
                    : [{ output: "receipt", record: "m1" }]),
                ],
              }),
      },
      {
        "outputs:print": (input) =>
          input.output === "receipt"
            ? { printed: false, error: "Yazıcı kapalı." }
            : { printed: true, error: null },
      }
    );
    render(<Intake bridge={bridge} />);
    fireEvent.click(screen.getByText("Teslim"));
    click("Teslim et");
    expect(
      await screen.findByText("İşaretli alanları doldurun.", {}, WAIT)
    ).toBeTruthy();
    expect(screen.getByText("İş emri numarasını yazın.")).toBeTruthy();
    expect(screen.getByText("Etiketi okutun ya da yazın.")).toBeTruthy();
    type("İş emri no", "IE000001");
    type("Okutulan etiket", "YANLIS");
    click("Teslim et");
    expect(await screen.findByText("Liste okunamadı.", {}, WAIT)).toBeTruthy();
    // The summary's own read refused too: no summary.
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(screen.queryByTestId("delivery-order")).toBeNull();
    findRefused = false;
    click("Teslim et");
    expect(
      (await screen.findAllByText("Bu numarada iş emri yok.", {}, WAIT)).length
    ).toBe(2);
    order = {
      workOrder: { id: "w1", version: 3, code: "IE000001", status: "done" },
      customer: "Ayşe Yılmaz",
      object: { code: "34 ORN 100", name: "Renault Clio" },
      total: 342_000,
      invoiced: false,
      due: 342_000,
    };
    // The number typed again: whose it is and what is owed, before the handover (audit N31).
    type("İş emri no", "IE000001 ");
    const summary = await screen.findByTestId("delivery-order", {}, WAIT);
    expect(summary.textContent).toContain(
      "IE000001 · 34 ORN 100 · Renault Clio · Ayşe Yılmaz"
    );
    expect(summary.textContent).toMatch(
      /Tutar 3\.420,00 TL · Kalan 3\.420,00 TL \(fatura kesilmedi\)/
    );
    click("Teslim et");
    expect(await screen.findByText("Yanlış etiket.", {}, WAIT)).toBeTruthy();
    expect(
      screen.getByText("Okutulan etiket bu iş emrinin değil.")
    ).toBeTruthy();
    type("Okutulan etiket", "IE000001");
    const amount = field("Tahsilat");
    fireEvent.change(amount, { target: { value: "120" } });
    fireEvent.blur(amount);
    await choose("Ödeme şekli", "Kredi kartı");
    type("Teslim alan", "Ahmet");
    click("Teslim et");
    expect(
      await screen.findByText(
        "Teslim edildi, iş emri kapandı. Teslim fişi: yazıcıya gönderildi. Makbuz basılamadı: Yazıcı kapalı.",
        {},
        WAIT
      )
    ).toBeTruthy();
    expect(bridge.invoke).toHaveBeenCalledWith("service:invoke", {
      channel: "intake.delivery.complete",
      input: {
        workOrder: "w1",
        version: 3,
        scan: "IE000001",
        payment: { amount: 12_000, method: "card" },
        handedTo: "Ahmet",
      },
    });
    status = "delivered";
    fireEvent.change(amount, { target: { value: "" } });
    fireEvent.blur(amount);
    type("Teslim alan", "");
    click("Teslim et");
    expect(
      await screen.findByText(
        /^Teslim edildi; teslim edilmeyen emanet var, iş emri açık\. Teslim fişi: yazıcıya gönderildi\./,
        {},
        WAIT
      )
    ).toBeTruthy();
    // Once invoiced, what is left of its invoice.
    order = { ...(order as object), invoiced: true, due: 0 };
    type("İş emri no", "IE000001");
    await vi.waitFor(() =>
      expect(screen.getByTestId("delivery-order").textContent).toMatch(
        /Kalan 0,00 TL$/
      )
    );
    // A number cleared shows no order.
    type("İş emri no", "");
    await vi.waitFor(() =>
      expect(screen.queryByTestId("delivery-order")).toBeNull()
    );
    fireEvent.click(screen.getByText("Kabul"));
    expect(await screen.findByTestId("intake-wizard", {}, WAIT)).toBeTruthy();
  });
});
