/**
 * Cloudflare Worker / Edge CORS Proxy for Laravel Playground Composer
 *
 * Delegates directly to the shared proxy policy and handler used by Cloudflare Pages Functions.
 */
import { handleProxyRequest } from "../../functions/__composer_proxy__.js";

export default {
  async fetch(request, env) {
    return handleProxyRequest(request, env);
  },
};
