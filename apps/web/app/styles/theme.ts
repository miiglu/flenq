export type ThemeName = "white" | "g100";

export const themeConfigs: Record<ThemeName, Record<string, string>> = {
  white: {
    interactive: "#0f62fe",
    interactiveHover: "#0353e9",
    interactiveActive: "#002d9c",
    focus: "#0f62fe",
    background: "#ffffff",
    supportWarning: "#f1c21b",
    linkPrimary: "#0f62fe",
    linkPrimaryHover: "#0043ce",
    buttonPrimary: "#0f62fe",
    buttonPrimaryHover: "#0353e9",
    buttonPrimaryActive: "#002d9c",
    iconInteractive: "#0f62fe",
    borderInteractive: "#0f62fe",
  },
  g100: {
    interactive: "#78a9ff",
    interactiveHover: "#a6c8ff",
    interactiveActive: "#002d9c",
    focus: "#78a9ff",
    background: "#161616",
    supportWarning: "#f1c21b",
    linkPrimary: "#78a9ff",
    linkPrimaryHover: "#a6c8ff",
    buttonPrimary: "#0f62fe",
    buttonPrimaryHover: "#0353e9",
    buttonPrimaryActive: "#002d9c",
    iconInteractive: "#78a9ff",
    borderInteractive: "#78a9ff",
  },
};

function toCssVar(key: string) {
  return `--cds-${key.replace(/([A-Z])/g, "-$1").toLowerCase()}`;
}

export function cssVarsForTheme(theme: ThemeName) {
  const cfg = themeConfigs[theme];
  const vars = Object.entries(cfg)
    .map(([k, v]) => `  ${toCssVar(k)}: ${v} !important;`)
    .join("\n");
  return `.cds--${theme} {\n${vars}\n}\n:root, [data-carbon-theme="${theme}"] {\n${vars}\n}\nhtml[data-carbon-theme="${theme}"] {\n${vars}\n}`;
}
