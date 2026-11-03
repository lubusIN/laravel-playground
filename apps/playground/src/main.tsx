import React from "react";
import ReactDOM from "react-dom/client";
import { App } from "./ui/App";
import { nodeRuntime } from "./node/nodeRuntime";
import { getPlaygroundApi } from "./php/client";
import "./ui/styles.css";

(window as any).__nodeRuntime = nodeRuntime;
(window as any).__getPlaygroundApi = getPlaygroundApi;

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
