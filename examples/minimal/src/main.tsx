import { createRoot } from "react-dom/client";

import App from "./components/app";
import Root from "./components/root";

const container = document.getElementById("root");
if (!container) throw new Error("Missing root element");

createRoot(container).render(
  <Root>
    <App />
  </Root>,
);
