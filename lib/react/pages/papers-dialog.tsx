import { WriteButton } from "@handijitcom/app-kit/react";
import { Modal, UIVariant } from "@handijitcom/ui";
import type { ReactElement } from "react";

/** A printed document of a record: its name, and what opens its preview and says whether it did. */
type Paper = {
  readonly id: string;
  readonly label: string;
  readonly open: () => Promise<boolean>;
};

/**
 * Diğer işlemler › Belgeler: the job's papers as it stands, each opened to be printed. The window
 * stays until the paper is there; one that could not be opened leaves it for another try.
 */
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
        <WriteButton
          key={id}
          type="button"
          isWrite={false}
          variant={UIVariant.SECONDARY}
          onClick={async () => {
            if (await open()) onClose();
          }}
        >
          {label}
        </WriteButton>
      ))}
    </div>
  </Modal>
);

export type { Paper };
export { PapersDialog };
