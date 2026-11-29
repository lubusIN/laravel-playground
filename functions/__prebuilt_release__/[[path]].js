import { handleReleaseRequest } from "../_prebuilt_release_delivery.mjs";

export function onRequest(context) {
  return handleReleaseRequest(context);
}
