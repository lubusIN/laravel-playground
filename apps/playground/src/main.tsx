import React from "react";
import ReactDOM from "react-dom/client";
import { App } from "./ui/App";
import { LinkGeneratorPage } from "./ui/LinkGeneratorPage";
import { isLinkGeneratorRoute } from "./setup/linkGeneratorService";
import { getDeploymentConfigValidation, isDedicatedDeployment } from "./setup/deploymentConfig";
import { nodeRuntime } from "./node/nodeRuntime";
import { getPlaygroundApi } from "./php/client";
import "./ui/styles.css";

(window as any).__nodeRuntime = nodeRuntime;
(window as any).__getPlaygroundApi = getPlaygroundApi;

const deploymentValidation = getDeploymentConfigValidation();
const isDedicated = isDedicatedDeployment(deploymentValidation.config);
const isGenerator = deploymentValidation.valid && !isDedicated && isLinkGeneratorRoute();

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    {isGenerator ? <LinkGeneratorPage /> : <App />}
  </React.StrictMode>
);
