import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { HousePanel } from "../../apps/admin/HousePanel.tsx";
createRoot(document.getElementById("panel")).render(createElement(HousePanel));
