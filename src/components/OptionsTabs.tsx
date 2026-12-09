"use client";

import { useState } from "react";
import { OptionsPaper } from "./OptionsPaper";
import { OptionsSpread } from "./OptionsSpread";
import { Segmented } from "./ui/Segmented";

/** The Options page: one tab per paper-traded NIFTY options strategy. */
export function OptionsTabs() {
  const [tab, setTab] = useState<"momentum" | "spread">("momentum");
  return (
    <div className="space-y-4">
      <Segmented
        options={[
          { value: "momentum", label: "Momentum buying (9:20 AM)" },
          { value: "spread", label: "Overnight spread · hedged selling (3:25 PM)" },
        ]}
        value={tab}
        onChange={setTab}
      />
      {tab === "momentum" ? <OptionsPaper /> : <OptionsSpread />}
    </div>
  );
}
