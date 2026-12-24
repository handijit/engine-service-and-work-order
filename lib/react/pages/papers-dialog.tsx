import { Button, Modal, UIVariant } from "@handijitcom/ui";
import type { ReactElement } from "react";

/** A printed document of a record: its name, and its preview. */
type Paper = {
  readonly id: string;
  readonly label: string;
  readonly open: () => void;
};

/** Diğer işlemler › Belgeler: the job's papers as it stands, each opened to be printed. */
const PapersDialog = ({
  isOpen,
  papers,
  onClose,
}: {
  readonly isOpen: boolean;
  readonly papers: readonly Paper[];
  readonly onClose: () => void;
}): ReactElement => (
  <Modal
    isOpen={isOpen}
    onClose={onClose}
    title="Belgeler"
    description="Açılan belgeyi yazdırabilir ya da PDF olarak kaydedebilirsiniz."
    size="compact"
    testId="papers-dialog"
  >
    <div className="hd-service-actions">
      {papers.map(({ id, label, open }) => (
        <Button
          key={id}
          type="button"
          variant={UIVariant.SECONDARY}
          onClick={() => {
            onClose();
            open();
          }}
        >
          {label}
        </Button>
      ))}
    </div>
  </Modal>
);

export type { Paper };
export { PapersDialog };
