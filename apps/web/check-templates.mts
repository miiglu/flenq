import { TEMPLATES } from "./app/components/editor/templates";
import { toReactFlowNodes } from "./app/lib/graph";

function outputHandles(node: { type?: string; data?: Record<string, unknown> }): string[] {
  const type = node.type ?? "unknown";
  const data = (node.data ?? {}) as { cases?: Array<{ name?: string }>; default?: string };
  if (type === "switch") {
    return [...(data.cases ?? []).map((c) => c.name ?? "case"), data.default ?? "default"];
  }
  if (type === "condition") return ["true", "false"];
  return ["main"];
}

let failures = 0;
for (const t of TEMPLATES) {
  const nodes = toReactFlowNodes(t.nodes as never) as Array<{ id: string; type?: string; data?: Record<string, unknown> }>;
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const problems: string[] = [];

  for (const e of t.edges) {
    const src = byId.get(e.source);
    const tgt = byId.get(e.target);
    if (!src) { problems.push(`${e.id}: source node '${e.source}' missing`); continue; }
    if (!tgt) { problems.push(`${e.id}: target node '${e.target}' missing`); continue; }
    if (e.sourceHandle !== undefined) {
      const handles = outputHandles(src);
      if (!handles.includes(e.sourceHandle)) {
        problems.push(`${e.id}: source '${e.source}' has no handle '${e.sourceHandle}' (rendered: ${handles.join(", ")})`);
      }
    }
  }
  if (problems.length) {
    failures++;
    console.log(`FAIL ${t.name} (${t.id})`);
    for (const p of problems) console.log(`    ${p}`);
  } else {
    console.log(`PASS ${t.name} (${t.id}) — all ${t.edges.length} edges resolve`);
  }
}
console.log(failures === 0 ? "\nALL TEMPLATES PASS" : `\n${failures} TEMPLATE(S) WITH PROBLEMS`);
process.exit(failures === 0 ? 0 : 1);