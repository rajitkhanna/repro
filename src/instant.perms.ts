import type { InstantRules } from "@instantdb/react";

const rules = {
  items: {
    allow: {
      view: "auth.id in data.ref('owner.id')",
      create: "auth.id != null",
      update: "auth.id in data.ref('owner.id')",
      delete: "auth.id in data.ref('owner.id')",
    },
  },
} satisfies InstantRules;

export default rules;
