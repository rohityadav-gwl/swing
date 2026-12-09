"use client";

import { useState } from "react";
import { OptionsPaper } from "./OptionsPaper";
import { OptionsSpread } from "./OptionsSpread";
import { OiTrap } from "./OiTrap";
import { Segmented } from "./ui/Segmented";

/** The Options page: one tab per paper-traded options strategy. */
export function OptionsTabs() {
  const [tab, setTab] = useState<"momentum" | "spread" | "oi-trap">("momentum");
  return (
    <div className="space-y-4">
      <Segmented
        options={[
          { value: "momentum", label: "Momentum buying (9:20 AM)" },
          { value: "spread", label: "Overnight spread · hedged selling (3:25 PM)" },
          { value: "oi-trap", label: "OI trap · F&O stocks" },
        ]}
        value={tab}
        onChange={setTab}
      />
      {tab === "momentum" ? <OptionsPaper /> : tab === "spread" ? <OptionsSpread /> : <OiTrap />}
    </div>
  );
}
