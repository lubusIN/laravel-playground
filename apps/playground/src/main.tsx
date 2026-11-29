import React from "react";
import ReactDOM from "react-dom/client";
import { App } from "./ui/App";
import { LinkGeneratorPage } from "./ui/LinkGeneratorPage";
import { isLinkGeneratorRoute } from "./setup/linkGeneratorService";
import { getDeploymentConfigValidation, isDedicatedDeployment } from "./setup/deploymentConfig";
import { nodeRuntime } from "./node/nodeRuntime";
import { reconcileProjectCheckpointRecords } from "./ui/projects/projectCheckpointRecords";
import { getPlaygroundApi } from "./php/client";
import "./ui/styles.css";

(window as any).__nodeRuntime = nodeRuntime;
(window as any).__getPlaygroundApi = getPlaygroundApi;

const deploymentValidation = getDeploymentConfigValidation();
const isDedicated = isDedicatedDeployment(deploymentValidation.config);
const isGenerator = deploymentValidation.valid && !isDedicated && isLinkGeneratorRoute();

const root = document.getElementById("root")!;
const render = () => {
  ReactDOM.createRoot(root).render(
    <React.StrictMode>
      {isGenerator ? <LinkGeneratorPage /> : <App />}
    </React.StrictMode>
  );
};
if (isGenerator) {
  render();
} else {
  void reconcileProjectCheckpointRecords().then(render).catch(error => {
    console.error("Could not recover project records:", error);
    root.textContent = "Could not recover saved project records. Check browser storage access and reload.";
  });
}
