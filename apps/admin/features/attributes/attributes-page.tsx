"use client";

import { useAdminChrome } from "../../components/admin-shell";
import { AdminProductAttributes } from "../../components/admin-product-attributes";

export function AttributesPage() {
  const { workspace, announce } = useAdminChrome();
  return (
    <AdminProductAttributes
      attributes={workspace.productAttributes}
      canWrite={workspace.can("product.write")}
      onSave={async (input, id) => {
        try {
          await workspace.saveProductAttribute(input, id);
          announce(id ? "ویژگی ذخیره شد." : "ویژگی تازه اضافه شد.");
          return true;
        } catch (error) {
          announce((error as Error).message);
          return false;
        }
      }}
      onDelete={async (id, options) => {
        try {
          await workspace.deleteProductAttribute(id, options);
          announce("ویژگی حذف شد.");
          return true;
        } catch (error) {
          announce((error as Error).message);
          return false;
        }
      }}
      onReorder={async (ids) => {
        try {
          await workspace.reorderProductAttributes(ids);
        } catch (error) {
          announce((error as Error).message);
        }
      }}
    />
  );
}
