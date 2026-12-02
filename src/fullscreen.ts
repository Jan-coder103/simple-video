/** Fullscreen the document so editor renders and dialogs stay in the same surface. */
export function mountFullscreen(controls: Element) {
  const button = document.createElement("button");
  button.className = "fullscreen-toggle";
  button.type = "button";
  const update = () => {
    const active = !!document.fullscreenElement;
    const label = active ? "Exit fullscreen" : "Enter fullscreen";
    button.setAttribute("aria-label", label);
    button.setAttribute("aria-pressed", String(active));
    button.title = label;
    button.innerHTML = `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${active ? '<path d="M4 9h5V4m6 0v5h5M4 15h5v5m6 0v-5h5"/>' : '<path d="M9 4H4v5m11-5h5v5M4 15v5h5m6 0h5v-5"/>'}</svg>`;
  };
  button.disabled = !document.fullscreenEnabled;
  button.onclick = async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
    } catch {
      button.title = "Fullscreen could not open. Click to try again.";
    }
  };
  // The editor replaces its chrome on edits; retain no listeners on old buttons.
  const observer = new MutationObserver(() => {
    if (!button.isConnected) {
      document.removeEventListener("fullscreenchange", update);
      observer.disconnect();
    }
  });
  controls.append(button);
  observer.observe(controls.parentElement!, { childList: true, subtree: true });
  // Also observe the app because its header itself is replaced.
  observer.observe(document.querySelector("#app")!, { childList: true });
  document.addEventListener("fullscreenchange", update);
  update();
}
