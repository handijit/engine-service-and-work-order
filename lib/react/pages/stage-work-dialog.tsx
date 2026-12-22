import { WriteFormDialog } from "@handijitcom/app-kit/react";
import {
  ChipGroup,
  Field,
  FormGrid,
  FormGridItem,
  toast,
} from "@handijitcom/ui";
import type { ReactElement } from "react";
import { useState } from "react";

import { sayError, useLoad, useService } from "../kit";
import type { Page } from "../kit";

type StageWork = {
  readonly stages: readonly {
    readonly stage: string;
    readonly label: string;
    readonly employees: readonly string[];
  }[];
};

/**
 * "Aşamalarda çalışanlar" (a prim rule by aşama payı, section 4.2): who worked each stage the
 * active rules share, so the month's prim is split among them. The other stages' records stay.
 */
const StageWorkDialog = ({
  workOrder,
  shared,
  onClose,
  onSaved,
}: {
  readonly workOrder: string;
  /** The stage keys the active rules share. */
  readonly shared: readonly string[];
  readonly onClose: () => void;
  readonly onSaved: () => void;
}): ReactElement => {
  const { call } = useService();
  const load = useLoad(async () => {
    const [work, staff] = await Promise.all([
      call<StageWork>("commission.stageWork.get", { workOrder }),
      call<Page<{ id: string; name: string; active: boolean }>>(
        "staff.employee:list",
        {
          limit: 200,
        }
      ),
    ]);
    return { stages: work.stages, staff: staff.rows };
  }, [workOrder]);
  const [chosen, setChosen] = useState<Readonly<Record<string, string[]>>>({});
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setSaving] = useState(false);
  const stages = load.data?.stages ?? [];
  const staff = load.data?.staff ?? [];
  const ofStage = (stage: StageWork["stages"][number]): string[] =>
    chosen[stage.stage] ?? [...stage.employees];
  const submit = async (): Promise<void> => {
    if (load.data === null) return;
    setSaving(true);
    try {
      await call("commission.stageWork.save", {
        workOrder,
        stages: stages.map((stage) => ({
          stage: stage.stage,
          employees: ofStage(stage),
        })),
      });
      toast.success("Aşamalarda çalışanlar kaydedildi.");
      onSaved();
    } catch (cause) {
      setError(sayError(cause));
      setSaving(false);
    }
  };
  return (
    <WriteFormDialog
      isOpen
      onClose={onClose}
      title="Aşamalarda çalışanlar"
      description="Aşama payı primi, her aşamada seçtiğiniz kişiler arasında bölünür."
      submitLabel="Kaydet"
      onSubmit={submit}
      isSubmitting={isSaving}
      error={error ?? load.error}
      size="standard"
      testId="stage-work-dialog"
    >
      <FormGrid>
        {stages
          .filter((stage) => shared.includes(stage.stage))
          .map((stage) => (
            <FormGridItem key={stage.stage} span={12}>
              <Field label={stage.label}>
                {(props) => (
                  <ChipGroup<string>
                    {...props}
                    isMultiple
                    label={stage.label}
                    options={staff
                      // Who left is offered only where they are recorded.
                      .filter(
                        (person) =>
                          person.active || stage.employees.includes(person.id)
                      )
                      .map((person) => ({
                        value: person.id,
                        label: person.name,
                      }))}
                    value={ofStage(stage)}
                    onChange={(value) =>
                      setChosen((before) => ({
                        ...before,
                        [stage.stage]: value,
                      }))
                    }
                  />
                )}
              </Field>
            </FormGridItem>
          ))}
      </FormGrid>
    </WriteFormDialog>
  );
};

export { StageWorkDialog };
