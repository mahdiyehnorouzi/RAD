import type { Preview } from "@storybook/react-vite";
import "./preview.css";

const preview: Preview = {
  globalTypes: {
    radTheme: {
      description: "RAD application theme",
      defaultValue: "admin",
      toolbar: {
        title: "Theme",
        icon: "paintbrush",
        items: [
          { value: "admin", title: "Admin" },
          { value: "storefront", title: "Storefront" },
        ],
        dynamicTitle: true,
      },
    },
  },
  initialGlobals: { radTheme: "admin" },
  decorators: [
    (Story, context) => (
      <div
        className="rad-story-stage"
        data-rad-theme={context.globals.radTheme}
        dir="rtl"
      >
        <Story />
      </div>
    ),
  ],
  parameters: {
    controls: { expanded: true },
    layout: "padded",
  },
};

export default preview;
