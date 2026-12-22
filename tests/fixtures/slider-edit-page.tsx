import { useState } from "react";
import { createRoot } from "react-dom/client";
import { RangeField } from "@/components/studio/StudioInspector";

const events: string[] = [];

function Page() {
  const [value, setValue] = useState(5);
  Object.assign(window, { events, setValue });
  return (
    <div style={{ width: 400, padding: 40 }}>
      <RangeField label="Level" min={0} max={10} step={1} value={value} format={String}
        onPreview={(next) => events.push(`preview ${next}`)}
        onCommit={(next) => { events.push(`commit ${next}`); setValue(next); }} />
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<Page />);
