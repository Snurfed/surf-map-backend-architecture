import { useEffect } from "react";

export default function GapInspector() {
  useEffect(() => {
    const header = document.querySelector(".appHeader");
    const next = header?.nextElementSibling; // whatever comes right after the header
    if (!header || !next) return;

    const firstChild = next.querySelector(":scope > *"); // the first child of the main wrapper

    const hb = header.getBoundingClientRect();
    const nb = next.getBoundingClientRect();
    const fb = firstChild?.getBoundingClientRect();

    const mt = firstChild ? getComputedStyle(firstChild).marginTop : "n/a";
    const pt = firstChild ? getComputedStyle(firstChild).paddingTop : "n/a";

    console.log("[GapInspector]");
    console.log(" header.bottom =", hb.bottom);
    console.log(" next.top      =", nb.top, "(should be ~header.bottom)");
    console.log(" firstChild.top=", fb?.top, "margin-top=", mt, "padding-top=", pt, firstChild);

    // Visualize culprit
    next.style.outline = "2px solid rgba(0,128,255,.35)";
    firstChild && (firstChild.style.outline = "2px dashed rgba(255,0,0,.6)");

    // Also print all margins on the first child
    if (firstChild) {
      const cs = getComputedStyle(firstChild);
      console.table({
        marginTop: cs.marginTop,
        paddingTop: cs.paddingTop,
        borderTopWidth: cs.borderTopWidth,
      });
    }
  }, []);

  return null;
}
