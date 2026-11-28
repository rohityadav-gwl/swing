import { z } from "zod";
import type { ParamDef, Params } from "./types";

export function defaultsOf(defs: ParamDef[]): Params {
  return Object.fromEntries(defs.map((d) => [d.key, d.default]));
}

/** Build a zod schema from param definitions; unknown keys are dropped, missing ones get defaults. */
export function schemaOf(defs: ParamDef[]) {
  return z.object(
    Object.fromEntries(
      defs.map((d) => {
        let s = z.coerce.number();
        if (d.int) s = s.int();
        if (d.min != null) s = s.min(d.min);
        if (d.max != null) s = s.max(d.max);
        return [d.key, s.default(d.default)];
      }),
    ),
  );
}

/** Validate a partial params object against defs, filling defaults. Throws a readable error. */
export function parseParams(defs: ParamDef[], input: unknown): Params {
  const r = schemaOf(defs).safeParse(input ?? {});
  if (!r.success) throw new Error(z.prettifyError(r.error));
  return r.data as Params;
}
