import type { Meta, StoryObj } from "@storybook/react-vite";
import { Button } from "./button";

const meta = {
  title: "Admin/Primitives/Button",
  component: Button,
  tags: ["autodocs"],
  args: {
    children: "ذخیره تغییرات",
    variant: "primary",
    size: "md",
  },
  argTypes: {
    variant: {
      control: "select",
      options: ["primary", "secondary", "danger", "ghost", "link"],
    },
    size: { control: "inline-radio", options: ["sm", "md"] },
    shape: { control: "inline-radio", options: ["default", "icon"] },
  },
} satisfies Meta<typeof Button>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Playground: Story = {};

export const Variants: Story = {
  render: () => (
    <div className="storybook-row">
      <Button>اصلی</Button>
      <Button variant="secondary">ثانویه</Button>
      <Button variant="danger">حذف</Button>
      <Button variant="ghost">متنی</Button>
      <Button variant="link">پیوند</Button>
    </div>
  ),
};

export const States: Story = {
  render: () => (
    <div className="storybook-row">
      <Button>فعال</Button>
      <Button disabled>غیرفعال</Button>
      <Button loading>در حال ذخیره</Button>
      <Button aria-pressed="true" variant="secondary">
        انتخاب‌شده
      </Button>
    </div>
  ),
};
