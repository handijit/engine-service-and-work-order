import { WhatsAppDialog } from "@handijitcom/app-kit/program-react";
import type { WhatsAppSent } from "@handijitcom/app-kit/program-react";
import {
  fillMessage,
  MESSAGE_TEXTS,
  objectIdentity,
} from "@handijitcom/engine-service-and-work-order";
import type {
  MessageKind,
  ServiceProgramProfile,
} from "@handijitcom/engine-service-and-work-order";
import {
  Button,
  formatDateTime,
  formatPhone,
  toast,
  UISize,
  UIVariant,
} from "@handijitcom/ui";
import type { ReactElement } from "react";
import { useEffect } from "react";
import { Whatsapp } from "react-bootstrap-icons";

import { sayError, useLoad, useService } from "./kit";

// "WhatsApp'ı metinle aç" in the engine's screens (ORTAK §13: the program sends nothing): a
// record's ready texts (Ayarlar › Mesaj metinleri) filled with the record's values and handed to
// app-kit's WhatsAppDialog, which opens WhatsApp with the one the user chose and changed.

/** A ready text that fits a record, with the record's values for its marks. */
type MessageAsk = {
  readonly kind: MessageKind;
  readonly values: Readonly<Record<string, string | null | undefined>>;
};

/** The person written to: the customer's name and phone (E.164, or null without one). */
type MessageRecipient = {
  readonly name: string;
  readonly phone: string | null;
};

type Company = { readonly name?: string; readonly phone?: string | null };

/**
 * The program's mark of an object in its ready texts: a vehicle's plate ({plaka}), else the
 * device ({cihaz}).
 */
const objectMarkOf = (
  profile: Pick<ServiceProgramProfile, "intake">
): string => (objectIdentity(profile).isVehicle ? "plaka" : "cihaz");

/** A planned moment as the ready texts write it: {tarih} "21.12.2026", {saat} "10:00". */
const momentValues = (
  iso: string
): { readonly tarih: string; readonly saat: string } => {
  const [tarih = "", saat = ""] = formatDateTime(iso).split(" ");
  return { tarih, saat };
};

/** The ready texts' marks of an object: its plate or code ({plaka}) and its name ({cihaz}). */
const objectValues = (
  code: string | null | undefined,
  name: string | null | undefined
): { readonly plaka: string; readonly cihaz: string } => ({
  plaka: code ?? "",
  cihaz:
    name === null || name === undefined || name === "" ? (code ?? "") : name,
});

/**
 * The message dialog of a record: the ready texts that fit it (`asks`, in order) read from the
 * settings, filled with the record's values, the customer's name and the company's name and phone,
 * then app-kit's WhatsAppDialog. Nothing shows until the texts are read; a failure says so and
 * closes it.
 */
const MessageDialog = ({
  recipient,
  asks,
  title,
  onClose,
  onOpened,
  onCopied,
}: {
  readonly recipient: MessageRecipient;
  readonly asks: readonly MessageAsk[];
  readonly title?: string;
  readonly onClose: () => void;
  readonly onOpened?: (sent: WhatsAppSent) => void | Promise<void>;
  readonly onCopied?: (sent: WhatsAppSent) => void | Promise<void>;
}): ReactElement | null => {
  const { call } = useService();
  const load = useLoad(async () => {
    const [settings, company] = await Promise.all([
      call<Record<string, { value: unknown }>>("core.settings.get", {
        keys: MESSAGE_TEXTS.map((text) => text.setting),
      }),
      call<Company | null>("shell.company.get", {}),
    ]);
    return { settings, company: company ?? {} };
  }, []);
  useEffect(() => {
    if (load.error === null) return;
    toast.error(sayError(load.error));
    onClose();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per failure
  }, [load.error]);
  if (load.data === null) return null;
  const { settings, company } = load.data;
  const common = {
    müşteri: recipient.name,
    firma: company.name ?? "",
    telefon:
      company.phone === null || company.phone === undefined
        ? ""
        : formatPhone(company.phone),
  };
  const texts = asks.map((ask) => {
    const text = MESSAGE_TEXTS.find((each) => each.kind === ask.kind);
    return {
      id: ask.kind,
      label: text?.label ?? ask.kind,
      text: fillMessage(
        String(text === undefined ? "" : (settings[text.setting]?.value ?? "")),
        { ...common, ...ask.values }
      ),
    };
  });
  return (
    <WhatsAppDialog
      isOpen
      onClose={onClose}
      {...(title === undefined ? {} : { title })}
      recipient={recipient}
      texts={texts}
      {...(onOpened === undefined ? {} : { onOpened })}
      {...(onCopied === undefined ? {} : { onCopied })}
      testId="message"
    />
  );
};

/**
 * A row's way to the message dialog: "Mesaj yaz" with WhatsApp's mark, small and without a
 * surface, under the phone it writes to (a stacked cell keeps the table's width).
 */
const MessageButton = ({
  onClick,
}: {
  readonly onClick: () => void;
}): ReactElement => (
  <Button
    variant={UIVariant.GHOST}
    size={UISize.XSMALL}
    startIcon={<Whatsapp aria-hidden="true" />}
    onClick={(event) => {
      // The row's own click opens its record; this one only the message.
      event.stopPropagation();
      onClick();
    }}
  >
    Mesaj yaz
  </Button>
);

/** A phone with its "Mesaj yaz" under it. */
const PhoneWithMessage = ({
  phone,
  onWrite,
}: {
  readonly phone: string;
  readonly onWrite: () => void;
}): ReactElement => (
  <span className="hd-service-phone">
    <span className="hd-service-nowrap">{formatPhone(phone)}</span>
    <MessageButton onClick={onWrite} />
  </span>
);

export type { MessageAsk, MessageRecipient };
export {
  MessageButton,
  MessageDialog,
  momentValues,
  objectMarkOf,
  objectValues,
  PhoneWithMessage,
};
