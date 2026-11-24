import React from "react";
import ReactDOM from "react-dom/client";
import { App } from "./ui/App";
import { LinkGeneratorPage } from "./ui/LinkGeneratorPage";
import { isLinkGeneratorRoute } from "./setup/linkGeneratorService";
import { nodeRuntime } from "./node/nodeRuntime";
import { getPlaygroundApi } from "./php/client";
import "./ui/styles.css";

(window as any).__nodeRuntime = nodeRuntime;
(window as any).__getPlaygroundApi = getPlaygroundApi;

const isGenerator = isLinkGeneratorRoute();

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    {isGenerator ? <LinkGeneratorPage /> : <App />}
  </React.StrictMode>
);
