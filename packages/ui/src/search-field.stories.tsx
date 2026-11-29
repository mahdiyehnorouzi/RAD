import { useState, type ComponentProps } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { AdminSearchField } from "./search-field";

const meta = {
  title: "Admin/Forms/Search Field",
  component: AdminSearchField,
  tags: ["autodocs"],
  args: {
    value: "",
    onChange: () => undefined,
    placeholder: "جست‌وجو در سفارش‌ها",
    "aria-label": "جست‌وجو در سفارش‌ها",
    clearLabel: "پاک کردن جست‌وجو",
  },
} satisfies Meta<typeof AdminSearchField>;

export default meta;
type Story = StoryObj<typeof meta>;

function SearchFieldDemo(props: ComponentProps<typeof AdminSearchField>) {
  const [value, setValue] = useState(props.value);
  return (
    <div style={{ width: "min(100%, 28rem)" }}>
      <AdminSearchField {...props} value={value} onChange={setValue} />
    </div>
  );
}

export const Empty: Story = {
  render: (args) => <SearchFieldDemo {...args} />,
};

export const WithQuery: Story = {
  args: { value: "سفارش شماره ۱۲۴" },
  render: (args) => <SearchFieldDemo {...args} />,
};
