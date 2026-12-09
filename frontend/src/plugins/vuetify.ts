import "vuetify/styles";
import "@mdi/font/css/materialdesignicons.css";
import { h } from "vue";
import { createVuetify, type IconProps, type IconSet } from "vuetify";
import { aliases, mdi } from "vuetify/iconsets/mdi";
import * as components from "vuetify/components";
import * as directives from "vuetify/directives";

// Map bare Material Symbols names used on Vuetify buttons (e.g. icon="close") to bundled MDI glyphs.
const BARE_MDI_ICONS: Record<string, string> = {
  close: "mdi-close",
  print: "mdi-printer",
};

export function resolveIconSpec(rawIcon: unknown): { kind: "mdi" | "ms"; icon: string } | null {
  if (typeof rawIcon !== "string") return null;
  const raw = rawIcon.trim();
  if (!raw) return null;
  if (BARE_MDI_ICONS[raw]) return { kind: "mdi", icon: BARE_MDI_ICONS[raw] };
  if (!raw.startsWith("mdi-") && !raw.includes(" ")) return { kind: "ms", icon: raw };
  return { kind: "mdi", icon: raw };
}

const mdiIconSet: IconSet = {
  component: (props: IconProps) => {
    const resolved = resolveIconSpec(props.icon);
    if (resolved?.kind === "ms") {
      return h(props.tag || "i", { class: "material-symbols-outlined ms-icon" }, resolved.icon);
    }
    return h(mdi.component, { tag: props.tag, icon: resolved?.icon ?? props.icon });
  },
};

/** Tema Web HRD Kencana — Steel Blue, gaya desktop klasik (sama seperti HRD Delphi). */
const kencanaTheme = {
  dark: false,
  colors: {
    primary: "#1B5E9E",
    "primary-darken-1": "#14487C",
    "primary-lighten-1": "#4C9BD6",
    secondary: "#12324F",
    "secondary-darken-1": "#0B2136",
    success: "#059669",
    info: "#1B5E9E",
    warning: "#D97706",
    error: "#DC2626",
    background: "#E8ECF1",
    surface: "#F0F3F8",
    "surface-variant": "#E0E4EA",
    "on-surface": "#12324F",
    "on-primary": "#ffffff",
  },
};

const kencanaDarkTheme = {
  dark: true,
  colors: {
    primary: "#4C9BD6",
    "primary-darken-1": "#1B5E9E",
    secondary: "#8494A7",
    success: "#34D399",
    info: "#60A5FA",
    warning: "#FBBF24",
    error: "#F87171",
    background: "#0B2136",
    surface: "#12324F",
    "surface-variant": "#1B3E60",
    "on-surface": "#E2E8F0",
    "on-primary": "#0B2136",
  },
};

export default createVuetify({
  components,
  directives,
  icons: {
    defaultSet: "mdi",
    aliases,
    sets: {
      mdi: mdiIconSet,
    },
  },
  theme: {
    defaultTheme: "kencanaTheme",
    themes: {
      kencanaTheme,
      kencanaDarkTheme,
    },
  },
  defaults: {
    VBtn: {
      style: "font-size: 11px; letter-spacing: 0.02em; font-weight: 600; border-radius: 8px;",
    },
    VTextField: {
      density: "compact",
      variant: "outlined",
      hideDetails: "auto",
      style: "font-size: 11px; border-radius: 8px;",
    },
    VSelect: {
      density: "compact",
      variant: "outlined",
      hideDetails: "auto",
      style: "font-size: 11px; border-radius: 8px;",
    },
    VAutocomplete: {
      density: "compact",
      variant: "outlined",
      hideDetails: "auto",
      style: "font-size: 11px; border-radius: 8px;",
    },
    VTextarea: {
      density: "compact",
      variant: "outlined",
      hideDetails: "auto",
      style: "font-size: 11px; border-radius: 8px;",
    },
    VCheckbox: {
      density: "compact",
      hideDetails: "auto",
    },
    VCard: {
      rounded: "lg",
      elevation: 0,
    },
    VDataTable: {
      density: "compact",
    },
  },
});
