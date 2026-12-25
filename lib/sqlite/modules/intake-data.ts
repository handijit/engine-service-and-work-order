import { withUnit } from "@handijitcom/domain-dynamic-form";
import type { DynamicFormService } from "@handijitcom/domain-dynamic-form/sqlite";

/**
 * A record's photo or signature as main hands it to a printout (`params.images`, read from
 * domain-attachment's `printables`): its tag, angle, title and the image as a `data:` URL.
 */
type PrintedImage = {
  readonly tag: string;
  readonly angle: string;
  readonly title: string;
  readonly image: string | null;
};

/** The images main handed in, of these tags, each with its angle's or its title's label. */
const imagesOf = (
  params: Readonly<Record<string, unknown>>,
  tags: readonly string[],
  labelOf: (angle: string) => string
): { label: string; image: string; angle: string }[] =>
  (Array.isArray(params.images) ? (params.images as PrintedImage[]) : [])
    .filter((image) => tags.includes(image.tag) && image.image !== null)
    .map((image) => ({
      label: image.angle === "" ? image.title : labelOf(image.angle),
      image: image.image as string,
      angle: image.angle,
    }));

/** An angle's label from the setting's list (`intake.angles`), else its code. */
const angleLabels =
  (angles: unknown) =>
  (angle: string): string =>
    (angles as { code: string; label: string }[]).find(
      (option) => option.code === angle
    )?.label ?? angle;

/** A scaled `Qty4` as the form shows it ("12,5"). */
const qtyText = (value: number): string =>
  String(value / 10_000).replace(".", ",");

/**
 * What a record's forms recorded, as a printout lists it: each field's label and its value in
 * words (a yes or no, the options chosen, a number with its unit, a text), "–" for a field left
 * unanswered (a question nobody asked is never printed as answered); photos and
 * signatures print as images, not here.
 */
const formAnswers = (
  forms: DynamicFormService,
  owner: { type: string; id: string }
): { label: string; value: string }[] =>
  forms.responses.list({ owner } as never).flatMap((row) => {
    const response = forms.responses.get(row.id) as NonNullable<
      ReturnType<typeof forms.responses.get>
    >;
    return response.revision.fields.flatMap((field) => {
      if (field.kind === "photo" || field.kind === "signature") return [];
      const answer = response.answers[field.code];
      if (answer === undefined) return [{ label: field.label, value: "–" }];
      const value = answer.value;
      const text =
        field.kind === "yes_no"
          ? value === true
            ? "Evet"
            : "Hayır"
          : field.kind === "choice"
            ? (Array.isArray(value) ? (value as string[]) : [value as string])
                .map(
                  (code) =>
                    (
                      field.options.find((option) => option.code === code) as {
                        label: string;
                      }
                    ).label
                )
                .join(", ")
            : field.kind === "number" || field.kind === "measurement"
              ? withUnit(qtyText(value as number), field.unit)
              : field.kind === "scale"
                ? String(value)
                : (value as string);
      return [{ label: field.label, value: text }];
    });
  });

export type { PrintedImage };
export { angleLabels, formAnswers, imagesOf };
