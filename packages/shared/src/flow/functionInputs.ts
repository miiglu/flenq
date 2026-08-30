/**
 * Function (sub-workflow) input contract — mirrors n8n's ExecuteWorkflowTrigger
 * Input data mode (see borrowed-baseline-spec.md §6.1). Persisted in
 * `UserFlowRow.inputs`. Both the callee schema and the caller's `config.inputs`
 * mapping are versioned here so caller + engine stay in sync.
 */

export type InputFieldType = "string" | "number" | "boolean" | "array" | "object" | "any";

export const TYPE_OPTIONS: Array<{ name: string; value: InputFieldType }> = [
  { name: "String", value: "string" },
  { name: "Number", value: "number" },
  { name: "Boolean", value: "boolean" },
  { name: "Array", value: "array" },
  { name: "Object", value: "object" },
  { name: "Any", value: "any" },
];

export type FunctionInputsSchema =
  | {
      inputSource: "workflowInputs";
      workflowInputs: { values: Array<{ name: string; type: InputFieldType; description?: string }> };
    }
  | { inputSource: "jsonExample"; jsonExample: string }
  | { inputSource: "passthrough" };

export const DEFAULT_SCHEMA: FunctionInputsSchema = { inputSource: "passthrough" };

/**
 * Normalize anything stored in `UserFlow.inputs` (legacy `[]`, old array of fields,
 * or new object shape) into a FunctionInputsSchema.
 */
export function parseFunctionInputs(raw: unknown): FunctionInputsSchema {
  if (!raw || typeof raw !== "object") return DEFAULT_SCHEMA;
  const obj = raw as Record<string, unknown>;
  const src = obj.inputSource as string | undefined;
  if (src === "workflowInputs" && obj.workflowInputs && typeof obj.workflowInputs === "object") {
    const wi = obj.workflowInputs as { values?: unknown };
    if (Array.isArray(wi.values)) {
      const values = wi.values
        .filter((v) => v && typeof v === "object" && typeof (v as { name?: unknown }).name === "string")
        .map((v) => {
          const r = v as { name: string; type?: string; description?: string };
          return { name: r.name, type: (r.type as InputFieldType) ?? "string", description: r.description };
        })
        .filter((v) => v.name.trim() !== "");
      return { inputSource: "workflowInputs", workflowInputs: { values } };
    }
  }
  if (src === "jsonExample" && typeof obj.jsonExample === "string") {
    return { inputSource: "jsonExample", jsonExample: obj.jsonExample };
  }
  if (src === "passthrough") return { inputSource: "passthrough" };

  // Legacy: inputs stored as plain array of fields (pre-schema)
  if (Array.isArray(raw)) {
    const values = (raw as unknown[])
      .filter((v) => v && typeof v === "object" && typeof (v as { name?: unknown }).name === "string")
      .map((v) => {
        const r = v as { name: string; type?: string };
        return { name: r.name, type: (r.type as InputFieldType) ?? "string" };
      })
      .filter((v) => v.name.trim() !== "");
    if (values.length) return { inputSource: "workflowInputs", workflowInputs: { values } };
  }

  return DEFAULT_SCHEMA;
}

/** Declared fields for a schema, regardless of source (workflowInputs / jsonExample). */
export function getDeclaredFields(schema: FunctionInputsSchema): Array<{ name: string; type: InputFieldType }> {
  if (schema.inputSource === "workflowInputs") return schema.workflowInputs.values;
  if (schema.inputSource === "jsonExample") {
    try {
      const parsed = JSON.parse(schema.jsonExample) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return Object.entries(parsed as Record<string, unknown>).map(([k, v]) => {
          let t: InputFieldType = "any";
          if (v === null) t = "any";
          else if (Array.isArray(v)) t = "array";
          else if (typeof v === "string") t = "string";
          else if (typeof v === "number") t = "number";
          else if (typeof v === "boolean") t = "boolean";
          else if (typeof v === "object") t = "object";
          return { name: k, type: t };
        });
      }
    } catch {}
    return [];
  }
  return [];
}
