export const icon = (name: "play" | "pause" | "save") =>
  `<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false" fill="currentColor">${name === "play" ? '<path d="M7 4v16l14-8z"/>' : name === "pause" ? '<path d="M6 4h4v16H6zm8 0h4v16h-4z"/>' : '<path d="M4 3h13l4 4v14H3V3zm3 1v6h10V4zm0 10v6h10v-6z"/>'}</svg>`;
