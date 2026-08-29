export type ThemeName = "white" | "g100";

export const themeConfigs: Record<ThemeName, Record<string, string>> = {
  white: {
    interactive: "#14b8a6",
    interactiveHover: "#0f766e",
    interactiveActive: "#115e59",
    focus: "#14b8a6",
    background: "#fdfcfb",
    supportWarning: "#fb923c",
    linkPrimary: "#0f766e",
    linkPrimaryHover: "#115e59",
    buttonPrimary: "#14b8a6",
    buttonPrimaryHover: "#0f766e",
    buttonPrimaryActive: "#115e59",
    iconInteractive: "#14b8a6",
    borderInteractive: "#14b8a6",
  },
  g100: {
    interactive: "#2dd4bf",
    interactiveHover: "#5eead4",
    interactiveActive: "#99f6e4",
    focus: "#2dd4bf",
    background: "#1c1917",
    supportWarning: "#fb923c",
    linkPrimary: "#5eead4",
    linkPrimaryHover: "#99f6e4",
    buttonPrimary: "#2dd4bf",
    buttonPrimaryHover: "#5eead4",
    buttonPrimaryActive: "#99f6e4",
    iconInteractive: "#2dd4bf",
    borderInteractive: "#2dd4bf",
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
