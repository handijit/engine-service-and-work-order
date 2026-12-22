import { WriteFormDialog } from "@handijitcom/app-kit/react";
import {
  Button,
  Field,
  FormGrid,
  FormGridItem,
  Select,
  UISize,
  UIVariant,
} from "@handijitcom/ui";
import type { ReactElement } from "react";
import { useState } from "react";

import { useLoad, useService } from "../kit";
import { MeasurementDialog } from "./measurements";
import type { OrderForms } from "./measurements";
import { LineDialog } from "./work-order-dialogs";

type Form = OrderForms["forms"][number];

/**
 * Saha dönüşü's Ölçüm ve parça (the `measurements` module; kombi servis K3): on an open job's row,
 * "Ölçüm" fills its device's measurement form (a device with several forms asks which first) and
 * "Parça" adds a part line to its work order, as Kalem ekle does.
 */
const FieldReturnExtras = ({
  workOrder,
}: {
  readonly workOrder: string;
}): ReactElement => {
  const { call } = useService();
  const [round, setRound] = useState(0);
  const [dialog, setDialog] = useState<
    | { kind: "choose" }
    | { kind: "measure"; form: Form }
    | { kind: "part" }
    | null
  >(null);
  const load = useLoad(
    () => call<OrderForms>("forms.measurement.ofWorkOrder", { workOrder }),
    [workOrder, round]
  );
  const forms = load.data?.forms ?? [];
  const measure = (): void => {
    const [only] = forms;
    setDialog(
      forms.length === 1 && only !== undefined
        ? { kind: "measure", form: only }
        : { kind: "choose" }
    );
  };
  return (
    <span className="hd-service-actions hd-service-nowrap">
      {forms.length === 0 ? null : (
        <Button
          size={UISize.SMALL}
          variant={UIVariant.SECONDARY}
          onClick={measure}
        >
          Ölçüm
        </Button>
      )}
      <Button
        size={UISize.SMALL}
        variant={UIVariant.SECONDARY}
        onClick={() => setDialog({ kind: "part" })}
      >
        Parça
      </Button>
      {dialog?.kind === "choose" ? (
        <FormChooser
          forms={forms}
          onClose={() => setDialog(null)}
          onChosen={(form) => setDialog({ kind: "measure", form })}
        />
      ) : null}
      {dialog?.kind === "measure" ? (
        <MeasurementDialog
          workOrder={workOrder}
          form={dialog.form}
          onClose={() => setDialog(null)}
          onSaved={() => {
            setDialog(null);
            setRound((value) => value + 1);
          }}
        />
      ) : null}
      {dialog?.kind === "part" ? (
        <LineDialog
          workOrder={workOrder}
          kind="part"
          onClose={() => setDialog(null)}
          onSaved={() => setDialog(null)}
        />
      ) : null}
    </span>
  );
};

/** Ölçüm formu (FormDialog 480): which of the device's forms to fill (a klima's two). */
const FormChooser = ({
  forms,
  onClose,
  onChosen,
}: {
  readonly forms: readonly Form[];
  readonly onClose: () => void;
  readonly onChosen: (form: Form) => void;
}): ReactElement => {
  const [chosen, setChosen] = useState<string | null>(
    forms[0]?.template ?? null
  );
  return (
    <WriteFormDialog
      isWrite={false}
      isOpen
      onClose={onClose}
      title="Ölçüm formu"
      submitLabel="Devam"
      onSubmit={() => {
        const form = forms.find((each) => each.template === chosen);
        if (form !== undefined) onChosen(form);
      }}
      size="compact"
      testId="measurement-form-chooser"
    >
      <FormGrid>
        <FormGridItem span={12}>
          <Field label="Form" isRequired>
            {(props) => (
              <Select<string>
                id={props.id}
                label="Form"
                options={forms.map((form) => ({
                  value: form.template,
                  label: form.name,
                }))}
                value={chosen}
                onChange={setChosen}
              />
            )}
          </Field>
        </FormGridItem>
      </FormGrid>
    </WriteFormDialog>
  );
};

export { FieldReturnExtras };
