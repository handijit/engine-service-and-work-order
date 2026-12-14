import { FirstRun } from "@handijitcom/app-kit/react";
import { Field, Input, SegmentedControl, Text } from "@handijitcom/ui";
import type { ReactElement, ReactNode } from "react";
import { useState } from "react";

import type { ServiceBridge } from "./bridge";
import { operationInvoke, valueOf } from "./bridge";

/** The company as the first start reads it (`shell.firstRun`). */
type Company = { readonly version: number; readonly name: string } | null;

/**
 * The first start of a new file (section 10, audit E21; app-kit's `FirstRun`): the company's name
 * and phone that head every document, then "örnek veriyle başla" or "boş başla". The sample is
 * loaded before the program opens, so its tour starts at once; "Şimdilik geç" opens it empty.
 * Either way the file is marked started (`shell.firstRun.done`).
 */
const ServiceFirstRun = ({
  bridge,
  programName,
  logo,
  company,
  onDone,
}: {
  readonly bridge: ServiceBridge;
  readonly programName: string;
  /** The program's logo (its D35 tile) beside the welcome (audit N33). */
  readonly logo?: ReactNode;
  readonly company: Company;
  readonly onDone: () => void;
}): ReactElement => {
  const invoke = operationInvoke(bridge);
  // Asked, not prefilled: the registry's name of a new file ("Firmam") must not reach documents.
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [start, setStart] = useState<"sample" | "empty">("sample");
  const [nameError, setNameError] = useState<string | null>(null);
  const done = async (): Promise<void> => {
    await valueOf(invoke("shell.firstRun.done", {}));
    onDone();
  };
  return (
    <FirstRun
      programName={programName}
      {...(logo === undefined ? {} : { logo })}
      onSkip={() => void done().catch(onDone)}
      onFinish={async () => {
        if (company !== null)
          await valueOf(
            invoke("shell.company.save", {
              version: company.version,
              name: name.trim(),
              ...(phone.trim() === "" ? {} : { phone: phone.trim() }),
            })
          );
        if (start === "sample") await valueOf(invoke("sample.load", {}));
        await done();
      }}
      steps={[
        {
          id: "company",
          label: "Firma",
          description: "Belgelerin başında görünür; Ayarlar'dan değişir.",
          render: () => (
            <div className="hd-service-fields">
              <Field
                label="Firma adı"
                isRequired
                requiredLabel="(zorunlu)"
                {...(nameError === null ? {} : { error: nameError })}
              >
                {(props) => (
                  <Input
                    {...props}
                    placeholder="Ör. Usta Oto Servis"
                    value={name}
                    onChange={(event) => setName(event.target.value)}
                  />
                )}
              </Field>
              <Field label="Telefon">
                {(props) => (
                  <Input
                    {...props}
                    type="tel"
                    value={phone}
                    onChange={(event) => setPhone(event.target.value)}
                  />
                )}
              </Field>
            </div>
          ),
          validate: () => {
            const missing =
              name.trim() === "" ? "Firmanızın adını yazın." : null;
            setNameError(missing);
            return missing;
          },
        },
        {
          id: "start",
          label: "Başlangıç",
          render: () => (
            <div className="hd-service-form">
              <SegmentedControl
                label="Nasıl başlansın?"
                value={start}
                onChange={setStart}
                options={[
                  { value: "sample", label: "Örnek veriyle başla" },
                  { value: "empty", label: "Boş başla" },
                ]}
              />
              <Text tone="secondary">
                {start === "sample"
                  ? "Örnek kayıtlar deneme sayaçlarına girmez; Ayarlar'dan tek düğmeyle silinir. Tur örnek veriyle başlar."
                  : "Program boş açılır; ilk kayıtlarınızı siz girersiniz."}
              </Text>
            </div>
          ),
        },
      ]}
    />
  );
};

export { ServiceFirstRun };
