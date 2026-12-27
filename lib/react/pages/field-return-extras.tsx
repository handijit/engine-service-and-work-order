import { Button, UISize, UIVariant } from "@handijitcom/ui";
import type { ReactElement } from "react";
import { useState } from "react";

import { useLoad, useService } from "../kit";
import { MeasurementDialog } from "./measurements";
import type { OrderForms } from "./measurements";
import { JobPartsDialog } from "./work-order-lines";

/**
 * Saha dönüşü's Ölçüm ve parça (the `measurements` module; kombi servis K3): on an open job's row,
 * "Ölçüm" fills its device's measurement form (one of several is chosen in the same window) and
 * "Parça" opens the job's parts, typed as on the work order.
 */
const FieldReturnExtras = ({
  workOrder,
}: {
  readonly workOrder: string;
}): ReactElement => {
  const { call } = useService();
  const [round, setRound] = useState(0);
  const [dialog, setDialog] = useState<"measure" | "part" | null>(null);
  const load = useLoad(
    () => call<OrderForms>("forms.measurement.ofWorkOrder", { workOrder }),
    [workOrder, round]
  );
  const [first, ...others] = load.data?.forms ?? [];
  return (
    <span className="hd-service-actions hd-service-nowrap">
      {first === undefined ? null : (
        <Button
          type="button"
          size={UISize.SMALL}
          variant={UIVariant.SECONDARY}
          onClick={() => setDialog("measure")}
        >
          Ölçüm
        </Button>
      )}
      <Button
        type="button"
        size={UISize.SMALL}
        variant={UIVariant.SECONDARY}
        onClick={() => setDialog("part")}
      >
        Parça
      </Button>
      {dialog === "measure" && first !== undefined && !load.isLoading ? (
        <MeasurementDialog
          workOrder={workOrder}
          forms={[first, ...others]}
          onClose={() => setDialog(null)}
          onSaved={() => {
            setDialog(null);
            setRound((value) => value + 1);
          }}
        />
      ) : null}
      {dialog === "part" ? (
        <JobPartsDialog workOrder={workOrder} onClose={() => setDialog(null)} />
      ) : null}
    </span>
  );
};

export { FieldReturnExtras };
