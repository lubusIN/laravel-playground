/**
 * Laravel Playground — API Tester Types
 */

export type HttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE" | "HEAD" | "OPTIONS";

export type BodyType = "none" | "json" | "text";

export type AuthType = "none" | "bearer";

export interface KeyValuePair {
  id: string;
  key: string;
  value: string;
  enabled: boolean;
}

export interface ApiRequestConfig {
  method: HttpMethod;
  url: string; // e.g. "/api/users"
  params: KeyValuePair[];
  headers: KeyValuePair[];
  bodyType: BodyType;
  bodyText: string;
  authType: AuthType;
  authToken: string;
}

export interface ApiResponseData {
  status: number;
  statusText: string;
  durationMs: number;
  headers: Record<string, string[] | string>;
  contentType: string;
  bodyText: string;
  isJson: boolean;
  jsonData?: any;
  bytesLength: number;
  errors?: string;
}

export interface DiscoveredRoute {
  method: string;
  uri: string;
  name: string | null;
  action?: string | null;
  middleware?: string[];
}

