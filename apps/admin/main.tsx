import { createRoot } from "react-dom/client";
const root = document.getElementById("root");
if (root)
  fetch("/api/health")
    .then((r) => r.json())
    .then((data) => createRoot(root).render(<h1>PP Ads · {data.database}</h1>));
