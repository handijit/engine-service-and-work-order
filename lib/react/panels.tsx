import { ShellBar, WriteButton } from "@handijitcom/app-kit/react";
import { UIVariant } from "@handijitcom/ui";
import type { StatusTabItem } from "@handijitcom/ui";
import type { ReactElement, ReactNode } from "react";

/**
 * A tab after a list page's states: a small list of the page's subject ("İş türleri") or its rules
 * ("Kurallar", always last; TASARIM section 2 "Menü mü, Ayarlar mı").
 */
type PagePanel = {
  readonly id: string;
  readonly label: string;
  readonly content: ReactNode;
};

/** The panels' tabs: a name without a count. */
const panelTabs = (panels: readonly PagePanel[]): StatusTabItem[] =>
  panels.map(({ id, label }) => ({ id, label }));

/** ListPage's `panel` while one of them is open: it stands in place of the list and its search. */
const panelOf = (
  panel: PagePanel | undefined
): { readonly panel?: ReactNode } =>
  panel === undefined ? {} : { panel: panel.content };

/** A small list's "… ekle": the page's primary in the top bar, where every page has it. */
const PanelAdd = ({
  label,
  onAdd,
}: {
  readonly label: string;
  readonly onAdd: () => void;
}): ReactElement => (
  <ShellBar
    actions={
      <WriteButton type="button" variant={UIVariant.PRIMARY} onClick={onAdd}>
        {label}
      </WriteButton>
    }
  />
);

export type { PagePanel };
export { PanelAdd, panelOf, panelTabs };
