import { useEffect, useRef, useState } from "react";
import CodeMirror from "@uiw/react-codemirror";
import { javascript } from "@codemirror/lang-javascript";
import { json } from "@codemirror/lang-json";
import { parser as jsParser } from "@lezer/javascript";
import { EditorView } from "@codemirror/view";
import { linter, lintGutter, type Diagnostic } from "@codemirror/lint";

// Extensions are defined at module scope (per-language) so CodeMirror never
// re-configures them on re-render — recreating extensions in-render triggers a
// costly editor reconstruction (see @uiw/react-codemirror docs). lineWrapping
// keeps long lines visible inside the panel width (no hidden horizontal
// scrollbar / no editor stretching past the inspector).
const WRAP = EditorView.lineWrapping;
const JS_EXT = [WRAP, javascript(), linter(jsSyntaxLint, { delay: 250 }), lintGutter()];
const JSON_EXT = [WRAP, json(), linter(jsonSyntaxLint, { delay: 250 }), lintGutter()];

/**
 * Live syntax linting for the script body. The runner compiles user code as
 * `new Function("ctx", "use strict; return (async()=>{ const {input, globals}=ctx; <code> })()")`
 * — so lint with the same wrapper to flag exactly the failures that would abort
 * a run. Bindings (`{{ … }}`) are masked with same-length valid-JS so offsets
 * stay aligned; `new Function` is the authority, Lezer locates the error span.
 */
function maskBindings(code: string): string {
  // Same-length mask so Lezer/Function offsets stay aligned with the doc. A
  // `$000…` identifier is valid (unlike `000…`, which strict mode reads as an
  // octal literal and rejects).
  return code.replace(/\{\{[\s\S]*?\}\}/g, (m) => "(" + "$" + "0".repeat(Math.max(0, m.length - 3)) + ")");
}

function jsSyntaxLint(view: EditorView): Diagnostic[] {
  const code = view.state.doc.toString();
  if (!code.trim()) return [];
  const parseable = maskBindings(code);
  try {
    // Compile-only: never invoked, so ctx/input/globals are never dereferenced.
    new Function("\"use strict\"; return (async () => { const { input, globals } = ctx; " + parseable + " })")();
    return [];
  } catch {
    // Find the first error node in the same masked string (offsets identical).
    let from = 0;
    const tree = jsParser.parse(parseable);
    tree.iterate({
      enter(n) {
        if (n.type.isError && from === 0) from = n.from;
      },
    });
    const to = Math.max(from + 1, Math.min(code.length, from + 8));
    return [{ from, to, severity: "error", message: "Syntax error", source: "syntax" }];
  }
}

/** Live JSON.parse validation (language = "json"). */
function jsonSyntaxLint(view: EditorView): Diagnostic[] {
  const code = view.state.doc.toString();
  if (!code.trim()) return [];
  try {
    JSON.parse(code);
    return [];
  } catch (e) {
    const err = e as Error;
    const pos = /position\s+(\d+)/.exec(err.message);
    const index = pos ? Number(pos[1]) : 0;
    const line = code.slice(0, index).split("\n").length;
    const col = index - code.lastIndexOf("\n", index - 1);
    const from = offsetAt(code, line, col);
    return [{ from, to: Math.min(code.length, from + 1), severity: "error", message: `Invalid JSON: ${err.message}`, source: "json" }];
  }
}

/** Convert a 1-indexed line/column to a flat document offset. */
function offsetAt(code: string, line: number, col: number): number {
  const lines = code.split("\n");
  const n = Math.min(Math.max(1, line), lines.length);
  let from = 0;
  for (let i = 0; i < n - 1; i++) from += lines[i]!.length + 1;
  return Math.min(code.length, from + Math.max(0, col - 1));
}

/** Derive the active Carbon theme from <html data-carbon-theme> so the editor
 *  follows the app's light/dark toggle without threading props through layers. */
function useAppIsDark(): boolean {
  const [dark, setDark] = useState<boolean>(() => {
    if (typeof document === "undefined") return false;
    return document.documentElement.getAttribute("data-carbon-theme") === "g100";
  });
  useEffect(() => {
    const el = document.documentElement;
    const update = () => setDark(el.getAttribute("data-carbon-theme") === "g100");
    update();
    const obs = new MutationObserver(update);
    obs.observe(el, { attributes: true, attributeFilter: ["data-carbon-theme"] });
    return () => obs.disconnect();
  }, []);
  return dark;
}

/**
 * CodeMirror 6 editor for code-property fields (spec §3.15). Wraps
 * `@uiw/react-codemirror` with:
 *  - syntax highlighting + line numbers + folding (basicSetup) keyed to the prop's language;
 *  - live syntax linting (`@codemirror/lint`): JS bodies are parsed with the same
 *    async wrapper the runner uses (bindings masked), JSON with JSON.parse — errors
 *    surface inline as red squiggles + gutter markers while typing;
 *  - a theme that follows the app's Carbon light/dark mode;
 *  - a stable controlled value (avoid editing while the value prop changes externally);
 *  - a `<Binding />` affordance that runs `onInsert` with the snippet — the parent
 *    decides whether to insert at the cursor (script body) or replace (others).
 *
 * The bound `EditorView` is exposed via `onInsertAtCursor` so a parent script
 * editor can dispatch a binding at the current cursor position.
 */

const CM_STYLE = {
  fontSize: "0.8rem",
  fontFamily: '"Geist Mono", ui-monospace, SFMono-Regular, Menlo, monospace',
};

export function ScriptCodeEditor({
  value,
  onChange,
  language = "js",
  placeholder,
  onReady,
}: {
  value: string;
  onChange: (next: string) => void;
  language?: "js" | "json";
  placeholder?: string;
  /** Called once the underlying CodeMirror view exists — the parent uses it
   *  to dispatch binding insertions at the editor cursor. */
  onReady?: (view: EditorView) => void;
}) {
  const viewRef = useRef<EditorView | null>(null);
  const isDark = useAppIsDark();

  return (
    <CodeMirror
      value={value}
      theme={isDark ? "dark" : "light"}
      height="280px"
      width="100%"
      minHeight="180px"
      placeholder={placeholder ?? "// write your script"}
      extensions={language === "json" ? JSON_EXT : JS_EXT}
      style={CM_STYLE as never}
      basicSetup={{ foldGutter: true, highlightActiveLine: true, drawSelection: true, allowMultipleSelections: false }}
      onChange={(next) => onChange(next)}
      onCreateEditor={(view) => {
        viewRef.current = view;
        onReady?.(view);
      }}
    />
  );
}

/**
 * Insert `snippet` at the editor's primary cursor (replacing any current
 * selection), then move the caret to the end of the inserted text.
 */
export function insertAtCursor(view: EditorView | null, snippet: string) {
  if (!view) return;
  const range = view.state.selection.main;
  view.dispatch(
    view.state.changeByRange((r) => ({
      changes: { from: r.from, to: r.to, insert: snippet },
      range: { anchor: r.from + snippet.length },
    })),
  );
  view.focus();
}