// Comes before the drawing in glass-page.ts and stands in for the app around it: a sheet to draw on, and an ear.
export const sheet = document.createElement("paper-hands");
sheet.style.cssText =
  "all:initial;position:fixed;inset:0;width:100vw;height:100vh;max-width:none;max-height:none;overflow:hidden;pointer-events:none;z-index:2147483647;display:block";
sheet.ariaHidden = "true";
sheet.inert = true;
const glass = sheet.attachShadow({ mode: "closed" });

export const ear: { arrived?: (seq: number) => void } = {};
const postMessage = (said: { arrived?: number; gone?: boolean }) => {
  if (said.arrived) ear.arrived?.(said.arrived);
  if (said.gone) sheet.remove();
};
// `paperStrip`: only the arm is drawn, not the whole page.
Object.assign(globalThis, { paperStrip: true, webkit: { messageHandlers: { hand: { postMessage } } } });

// The drawing puts itself into the body. In this world, and until it has done so, that is the glass.
Object.defineProperty(document, "body", {
  configurable: true,
  value: { append: (...parts: Node[]) => glass.append(...parts) },
});
