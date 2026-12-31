import { useReadOnly, WriteButton } from "@handijitcom/app-kit/react";
import { IconButton, Menu, UISize, UIVariant } from "@handijitcom/ui";
import type { DataTableCellEdit, DataTableColumn } from "@handijitcom/ui";
import { textCell } from "@handijitcom/ui/table-cells";
import type { ReactElement, ReactNode } from "react";
import { ThreeDots } from "react-bootstrap-icons";

import { phoneText } from "./views";

/**
 * Words of a list on one line: what does not fit is cut, the count of the rest ("+2") never is,
 * and the pointer shows all of it.
 */
const OneLine = ({
  text,
  all,
  isRoomy = false,
}: {
  readonly text: string | null;
  readonly all: string | null;
  /** The table has room to spare, so more of the words stand. */
  readonly isRoomy?: boolean;
}): ReactElement => {
  if (text === null) return <>–</>;
  const more = / \+\d+$/.exec(text)?.[0] ?? "";
  return (
    <span
      className={`hd-service-one-line${isRoomy ? " hd-service-one-line--roomy" : ""}`}
      title={all ?? text}
    >
      <span>{text.slice(0, text.length - more.length)}</span>
      {more === "" ? null : <span>{more.trim()}</span>}
    </span>
  );
};

/** What a row's button does. */
type RowAction = {
  readonly label: string;
  readonly onPress: () => void | Promise<void>;
  /** It only opens a window or reads: open in the read-only mode too. */
  readonly isReading?: boolean;
};

/** The buttons a row shows; the rest are in its ⋯. */
const SHOWN = 2;

/**
 * A row's actions, the most used first: two of them are buttons and the others wait in ⋯, so a
 * list with a long name and plate still shows every one at 1280 without scrolling sideways.
 */
const RowActions = ({
  of,
  actions,
  more = [],
}: {
  /** The row's name, said with ⋯. */
  readonly of: string;
  readonly actions: readonly RowAction[];
  /** What always waits in ⋯, so that a row's button does not move with its state. */
  readonly more?: readonly RowAction[];
}): ReactElement => {
  const readOnly = useReadOnly();
  const waiting = [...actions.slice(SHOWN), ...more];
  return (
    <div className="hd-service-actions hd-service-nowrap">
      {actions.slice(0, SHOWN).map(({ label, onPress, isReading = false }) => (
        <WriteButton
          key={label}
          type="button"
          isWrite={!isReading}
          variant={UIVariant.SECONDARY}
          size={UISize.SMALL}
          onClick={() => onPress()}
        >
          {label}
        </WriteButton>
      ))}
      {waiting.length === 0 ? null : (
        // The row's own press opens the record; the menu's presses stay here.
        <span role="presentation" onClick={(event) => event.stopPropagation()}>
          <Menu
            label="Diğer işlemler"
            align="end"
            trigger={
              <IconButton
                icon={<ThreeDots aria-hidden="true" />}
                label={`Diğer işlemler, ${of}`}
                size="sm"
              />
            }
            items={waiting.map(({ label, onPress, isReading = false }) => ({
              id: label,
              label,
              onSelect: onPress,
              ...(readOnly === null || isReading
                ? {}
                : { isDisabled: true, disabledReason: readOnly.tooltip }),
            }))}
          />
        </span>
      )}
    </div>
  );
};

type PhoneCell<Row> = {
  readonly phone: (row: Row) => string | null;
  readonly canEdit?: (row: Row) => boolean;
  readonly onSave: (row: Row, phone: string) => Promise<string | null>;
};
/** A phone typed in its cell as it is read ("0532 …"), not as it is kept ("+90532…"). */
const phoneCell = <Row,>({
  phone,
  ...rest
}: PhoneCell<Row>): DataTableCellEdit<Row> =>
  textCell<Row>({
    type: "tel",
    placeholder: "Telefon ekleyin",
    value: (row) => phoneText(phone(row)),
    ...rest,
  });

/**
 * The customer of a call list: the name and, under it, the phone, typed in its place. The two
 * share a column, so the row's buttons fit beside them; the printed list has the phone's own.
 */
const customerPhoneColumn = <Row,>({
  name,
  label = "Müşteri",
  ...rest
}: PhoneCell<Row> & {
  readonly name: (row: Row) => ReactNode;
  readonly label?: string;
}): DataTableColumn<Row> => {
  const cell = phoneCell(rest);
  const phoneOf = (row: Row): string | null =>
    phoneText(rest.phone(row)) || null;
  return {
    key: "customer",
    label,
    className: "hd-service-who",
    isAlwaysVisible: true,
    render: name,
    edit: {
      draw: (slot) => (
        <div className="hd-service-stack">
          <span>{name(slot.row)}</span>
          <div className="hd-service-sub">
            {cell.draw({ ...slot, label: "Telefon", render: phoneOf })}
          </div>
        </div>
      ),
    },
  };
};

/** What goes with a cell's words, small and on one line under them; nothing for no words. */
const Note = ({
  children,
}: {
  readonly children: string;
}): ReactElement | null =>
  children === "" ? null : (
    <div className="hd-service-line__note hd-service-under" title={children}>
      {children}
    </div>
  );

/** Whose a row is: the name and, under it, the phone as it is read. */
const Who = ({
  name,
  phone,
}: {
  readonly name: ReactNode;
  readonly phone: string | null;
}): ReactElement => (
  <>
    {name}
    <Note>{phoneText(phone)}</Note>
  </>
);

export type { RowAction };
export { customerPhoneColumn, Note, OneLine, phoneCell, RowActions, Who };
