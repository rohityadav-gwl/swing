"use client";

import { isShown, type ParamDef, type Params } from "@/engine/types";
import { Segmented } from "./ui/Segmented";

/** Renders any list of ParamDefs, grouped. Defs with `choices` become buttons; the rest number boxes. Groups in `collapsed` start closed. */
export function ParamFields({
  defs, value, onChange, collapsed = [],
}: { defs: ParamDef[]; value: Params; onChange: (v: Params) => void; collapsed?: string[] }) {
  const shown = defs.filter((d) => isShown(d, value)); // hide settings that do nothing with the current choices
  const groups = [...new Set(shown.map((d) => d.group ?? "Settings"))];
  return (
    <div className="space-y-2">
      {groups.map((g) => (
        <details key={g} open={!collapsed.includes(g)} className="group">
          <summary className="cursor-pointer py-1 text-xs font-semibold tracking-wide text-slate-500 uppercase select-none">{g}</summary>
          <div className="grid grid-cols-2 gap-3 pt-1 pb-2">
            {shown.filter((d) => (d.group ?? "Settings") === g).map((d) => (
              <div key={d.key} className={d.choices ? "col-span-2" : ""}>
                <label className="label" title={d.hint}>
                  {d.label}
                  {d.hint && <span className="ml-1 cursor-help text-slate-400">ⓘ</span>}
                </label>
                {d.choices ? (
                  <Segmented size="xs" options={d.choices} value={value[d.key] ?? d.default} onChange={(v) => onChange({ ...value, [d.key]: v })} />
                ) : (
                  <input
                    className="input"
                    type="number"
                    step={d.step ?? 1}
                    min={d.min}
                    max={d.max}
                    value={value[d.key] ?? d.default}
                    onChange={(e) => onChange({ ...value, [d.key]: Number(e.target.value) })}
                  />
                )}
              </div>
            ))}
          </div>
        </details>
      ))}
    </div>
  );
}
