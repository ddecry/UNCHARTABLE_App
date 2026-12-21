import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";

// Track whether the last interaction came from the mouse or the keyboard, so focus
// rings show only while navigating with the keyboard.
const root = document.documentElement;
root.dataset.input = "mouse";
window.addEventListener("pointerdown", () => { root.dataset.input = "mouse"; }, true);
window.addEventListener("keydown", (event) => {
  if (event.key === "Tab" || event.key.startsWith("Arrow")) root.dataset.input = "keyboard";
}, true);

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
