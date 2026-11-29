// A browser-only tour. This module never accesses the server, storage or the Even Hub bridge.
const updates = [
  {
    kind: "Plan change",
    title: "Prototype review moved",
    byline: "Maya · Build night",
    quote:
      "Let’s meet at 6:30 at the library instead. The café closes early tonight.",
    display: "Plans changed.\nLibrary · 6:30 PM",
  },
  {
    kind: "Question",
    title: "Bring the prototype?",
    byline: "Maya · Direct message",
    quote:
      "Could you bring the prototype tomorrow? I’d like to show the new case.",
    display: "Maya has a question.\nBring the prototype?",
  },
  {
    kind: "Commitment",
    title: "Send the final notes",
    byline: "You · Design studio",
    quote: "I’ll send the final notes before Friday morning.",
    display: "You offered to send notes.\nDue Friday morning.",
  },
];

export function bindSampleWorkspace(el: (id: string) => HTMLElement) {
  const dialog = el("sample-dialog") as HTMLDialogElement;
  const buttons = updates.map((update, index) => {
    const button = document.createElement("button");
    const label = document.createElement("span");
    label.textContent = update.kind;
    const title = document.createElement("strong");
    title.textContent = update.title;
    button.type = "button";
    button.append(label, title);
    button.setAttribute("aria-controls", "sample-source");
    button.onclick = () => select(index);
    return button;
  });
  function select(index: number) {
    const { byline, quote, display } = updates[index];
    buttons.forEach((button, i) =>
      button.setAttribute("aria-pressed", String(index === i)),
    );
    el("sample-byline").textContent = byline;
    el("sample-quote").textContent = quote;
    el("sample-hud").textContent = display;
  }
  el("sample-items").append(...buttons);
  el("open-sample").onclick = () => {
    select(0);
    dialog.showModal();
  };
  el("close-sample").onclick = () => dialog.close();
}
