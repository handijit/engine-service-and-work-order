import { GlobalSearch, useNavigation } from "@handijitcom/app-kit/react";
import type { SearchHit } from "@handijitcom/app-kit/react";
import { useProgramClient } from "@handijitcom/app-kit/program-react";
import { inSentence, termOf } from "@handijitcom/engine-service-and-work-order";
import type { ServiceProgramProfile } from "@handijitcom/engine-service-and-work-order";
import type { ReactElement } from "react";
import {
  Archive,
  BoxSeam,
  ClipboardCheck,
  People,
  Upc,
} from "react-bootstrap-icons";

import type { ServiceRoute } from "./routes";

/** The page of a found record, by its kind (the data process's `shell.search`). */
const PAGE_OF = {
  "work-order": "work-order",
  object: "object",
  account: "customer",
  product: "part",
  kept: "storage-item",
} as const satisfies Readonly<Record<string, ServiceRoute["view"]>>;

const ICONS = {
  "work-order": <ClipboardCheck />,
  object: <Upc />,
  account: <People />,
  product: <BoxSeam />,
  kept: <Archive />,
};

/**
 * The top bar's search on every page but a wizard's (Ctrl+K, TASARIM section 2): a work order by its number, a
 * vehicle or device by its plate or serial, a customer by name or phone, a part by name or code.
 */
const ServiceSearch = ({
  profile,
}: {
  readonly profile: ServiceProgramProfile;
}): ReactElement => {
  const client = useProgramClient();
  const navigation = useNavigation<ServiceRoute>();
  const term = termOf(profile.terms);
  const names = [
    "Müşteri",
    inSentence(term("object")),
    inSentence(term("workOrder")),
    ...(profile.menu.includes("parts") ? [inSentence(term("part"))] : []),
  ];
  return (
    <GlobalSearch<SearchHit>
      search={(text) =>
        client.run<readonly SearchHit[]>("shell.search", {
          text: text.slice(0, 100),
        })
      }
      onOpen={(hit) =>
        navigation.navigate({
          view: PAGE_OF[hit.kind as keyof typeof PAGE_OF],
          id: String(hit.id),
        })
      }
      icons={ICONS}
      kindLabels={{
        "work-order": term("workOrder"),
        object: term("object"),
        account: "Müşteri",
        product: term("part"),
        kept: term("custody"),
      }}
      placeholder={`${names.slice(0, -1).join(", ")} ya da ${String(names.at(-1))} ara`}
    />
  );
};

export { ServiceSearch };
