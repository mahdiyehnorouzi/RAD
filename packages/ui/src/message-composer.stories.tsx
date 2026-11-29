import { useState, type ComponentProps } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { AdminMessageComposer } from "./message-composer";

const meta = {
  title: "Admin/Forms/Message Composer",
  component: AdminMessageComposer,
  tags: ["autodocs"],
  args: {
    value: "",
    onChange: () => undefined,
    onSend: () => undefined,
    placeholder: "پیام خود را بنویسید…",
    sendLabel: "ارسال پیام",
  },
} satisfies Meta<typeof AdminMessageComposer>;

export default meta;
type Story = StoryObj<typeof meta>;

function MessageComposerDemo(
  props: ComponentProps<typeof AdminMessageComposer>,
) {
  const [value, setValue] = useState(props.value);
  const [sent, setSent] = useState("");

  return (
    <div style={{ width: "min(100%, 42rem)" }}>
      {sent ? <p role="status">آخرین پیام ارسال‌شده: {sent}</p> : null}
      <AdminMessageComposer
        {...props}
        value={value}
        onChange={setValue}
        onSend={() => {
          setSent(value.trim());
          setValue("");
        }}
      />
    </div>
  );
}

export const Interactive: Story = {
  render: (args) => <MessageComposerDemo {...args} />,
};

export const Error: Story = {
  args: {
    value: "پیام در حال بررسی است",
    error: "ارسال پیام انجام نشد.",
    errorAction: { label: "تلاش دوباره", onClick: () => undefined },
  },
  render: (args) => <MessageComposerDemo {...args} />,
};

export const Sending: Story = {
  args: { value: "در حال ارسال…", sending: true },
  render: (args) => <MessageComposerDemo {...args} />,
};
