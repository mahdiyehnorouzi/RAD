"use client";

import { useSearchParams } from "next/navigation";
import { resolveFormParam } from "./custom-designer/const/order-options";
import { useDesigner, CustomDesigner } from "./custom-designer";

export function CustomOrderStart() {
  const designer = useDesigner();
  const searchParams = useSearchParams();
  const requestedForm = resolveFormParam(searchParams.get("form"));

  return (
    <div className="custom-order-route">
      <CustomDesigner designer={designer} requestedForm={requestedForm} />
    </div>
  );
}
