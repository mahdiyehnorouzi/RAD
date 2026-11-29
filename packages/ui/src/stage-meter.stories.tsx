import type { Meta, StoryObj } from "@storybook/react-vite";
import { StageMeter } from "./stage-meter";

const meta = {
  title: "Shared/Progress/Stage Meter",
  component: StageMeter,
  tags: ["autodocs"],
  args: {
    index: 2,
    total: 5,
    kicker: "مرحله ساخت",
    label: "پرداخت نهایی",
    countLabel: "۳ از ۵",
    nextKicker: "مرحله بعد",
    nextLabel: "بسته‌بندی و ارسال",
  },
  argTypes: {
    index: { control: { type: "number", min: 0, max: 8 } },
    total: { control: { type: "number", min: 1, max: 10 } },
    compact: { control: "boolean" },
  },
} satisfies Meta<typeof StageMeter>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Playground: Story = {};

export const Compact: Story = {
  args: { compact: true },
};
