// Adds a Copy button to each command. Lists with a choice of systems are left out.
for (const code of document.querySelectorAll("pre > code")) {
  const text = code.textContent.trim();
  if (!navigator.clipboard || /^#/m.test(text)) continue;
  const box = document.createElement("div");
  box.className = "cmd";
  const button = document.createElement("button");
  button.type = "button";
  button.setAttribute("aria-live", "polite");
  const icon = (d) => `<svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const show = (label, d) => { button.innerHTML = icon(d) + label; };
  const ready = () => show("Copy", '<rect x="7" y="7" width="10" height="10" rx="2"/><path d="M13 7V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h2"/>');
  let timer;
  button.addEventListener("click", async () => {
    clearTimeout(timer);
    try {
      await navigator.clipboard.writeText(text);
      show("Copied", '<path d="m4 10.5 4 4 8-9"/>');
    } catch {
      getSelection().selectAllChildren(code);
      show("Selected", '<path d="M10 5v6M10 14.5v.1"/>');
    }
    timer = setTimeout(ready, 2000);
  });
  ready();
  code.parentElement.replaceWith(box);
  box.append(code.parentElement, button);
}
