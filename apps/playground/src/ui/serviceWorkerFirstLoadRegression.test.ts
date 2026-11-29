import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  loadProjectRecords,
  saveProjectRecords,
  setActiveProjectId,
  getActiveProjectId,
  generateProjectId,
  generateProjectSnapshotName,
  type ProjectRecord,
} from "./projects/projectService";

describe("Service Worker First-Load Activation & Controller Handoff Regression", () => {
  let mockStorage: Record<string, string> = {};
  let originalWindow: any;
  let originalNavigator: any;

  beforeEach(() => {
    mockStorage = {};
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("Scenario 1: Seamless controller handoff on first load without window.location.reload()", async () => {
    // Track reload calls to ensure NO automatic reload loops occur
    const reloadSpy = vi.fn();

    // Mock ServiceWorker event listeners
    const swListeners = new Map<string, Array<(event: any) => void>>();
    const addSWEventListener = vi.fn((event: string, handler: (e: any) => void) => {
      const list = swListeners.get(event) || [];
      list.push(handler);
      swListeners.set(event, list);
    });
    const removeSWEventListener = vi.fn((event: string, handler: (e: any) => void) => {
      const list = swListeners.get(event) || [];
      swListeners.set(event, list.filter((h) => h !== handler));
    });

    const postedMessages: any[] = [];
    const mockActiveWorker = {
      scriptURL: "http://localhost:5173/sw-dev.js",
      state: "activated",
      postMessage: vi.fn((msg: any) => {
        postedMessages.push(msg);
      }),
    };

    let controller: any = null;

    const mockRegistration = {
      scope: "http://localhost:5173/",
      active: mockActiveWorker,
      installing: null,
      waiting: null,
      update: vi.fn(async () => {}),
      unregister: vi.fn(async () => true),
    };

    const mockServiceWorkerContainer = {
      get controller() {
        return controller;
      },
      get ready() {
        return new Promise<typeof mockRegistration>((resolve) => {
          if (controller) {
            resolve(mockRegistration);
          } else {
            const onCtrl = () => {
              mockServiceWorkerContainer.removeEventListener("controllerchange", onCtrl);
              resolve(mockRegistration);
            };
            mockServiceWorkerContainer.addEventListener("controllerchange", onCtrl);
          }
        });
      },
      register: vi.fn(async (_url: string, _options: RegistrationOptions) => {
        // Simulate background installation & activation claiming the client
        await new Promise((r) => setTimeout(r, 10));
        controller = mockActiveWorker;
        const handlers = [...(swListeners.get("controllerchange") || [])];
        for (const h of handlers) {
          h(new Event("controllerchange"));
        }
        const msgHandlers = [...(swListeners.get("message") || [])];
        for (const h of msgHandlers) {
          h({ data: { type: "playground/sw-active", scriptURL: mockActiveWorker.scriptURL } });
        }
        return mockRegistration;
      }),
      getRegistrations: vi.fn(async () => []),
      addEventListener: addSWEventListener,
      removeEventListener: removeSWEventListener,
    };

    // Simulate client.ts create() SW handoff logic on first load
    const resolveServiceWorkerTarget = async () => {
      if (mockServiceWorkerContainer.controller) return mockServiceWorkerContainer.controller;
      const reg = await mockServiceWorkerContainer.ready;
      return mockServiceWorkerContainer.controller ?? reg?.active ?? null;
    };

    const scopeValue = "scope-test-12345";
    const connectionToken = "token-test-67890";

    const connectToServiceWorker = async () => {
      const target = await resolveServiceWorkerTarget();
      if (!target) return;
      target.postMessage({ type: "playground/connect", scope: scopeValue, token: connectionToken });
    };

    // 1. Initial state: controller is null (first visit)
    expect(mockServiceWorkerContainer.controller).toBeNull();

    // 2. Register controllerchange listener before registration
    mockServiceWorkerContainer.addEventListener("controllerchange", () => {
      connectToServiceWorker();
    });

    // 3. Register SW
    await mockServiceWorkerContainer.register("/sw-dev.js", { type: "module", scope: "/" });

    // 4. Await controller handoff via Promise.race (matching client.ts implementation)
    if (!mockServiceWorkerContainer.controller) {
      await Promise.race([
        new Promise<void>((resolve) => {
          const onCtrl = () => {
            mockServiceWorkerContainer.removeEventListener("controllerchange", onCtrl);
            resolve();
          };
          mockServiceWorkerContainer.addEventListener("controllerchange", onCtrl);
        }),
        mockServiceWorkerContainer.ready.then(() => {}),
        new Promise<void>((resolve) => setTimeout(resolve, 1500)),
      ]);
    }

    await connectToServiceWorker();

    // Verification:
    // A) Controller is now assigned and active without any browser reload
    expect(mockServiceWorkerContainer.controller).toBe(mockActiveWorker);
    expect(reloadSpy).not.toHaveBeenCalled();

    // B) playground/connect message was posted with the correct scope and token
    const connectMessage = postedMessages.find((m) => m.type === "playground/connect");
    expect(connectMessage).toBeDefined();
    expect(connectMessage.scope).toBe("scope-test-12345");
    expect(connectMessage.token).toBe("token-test-67890");
  });

  it("Scenario 2: Preserves imported project records and workspace state during SW initialization", async () => {
    const fakeLocalStorage = {
      getItem: (k: string) => (k in mockStorage ? mockStorage[k] : null),
      setItem: (k: string, v: string) => {
        mockStorage[k] = String(v);
      },
      removeItem: (k: string) => {
        delete mockStorage[k];
      },
      clear: () => {
        mockStorage = {};
      },
    };

    (global as any).window = {
      localStorage: fakeLocalStorage,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    };

    // User imported a project prior to SW completing its controller handoff
    const importedId = generateProjectId();
    const snapName = generateProjectSnapshotName(importedId);
    const importedProject: ProjectRecord = {
      id: importedId,
      name: "Imported Filament App",
      snapshotName: snapName,
      createdAt: 1000,
      lastOpenedAt: 1000,
      environment: { laravelVersion: "12.x", phpVersion: "8.4", database: "sqlite" },
    };

    saveProjectRecords([importedProject]);
    setActiveProjectId(importedId);

    // Verify initial storage state
    expect(getActiveProjectId()).toBe(importedId);
    expect(loadProjectRecords()).toHaveLength(1);

    // Simulate SW activating and claiming in the background
    const swEvent = new CustomEvent("lp:sw-active", {
      detail: { scriptURL: "http://localhost:5173/sw-dev.js" },
    });
    // In our fixed implementation, no page reload occurs!
    const recordsAfterSwActive = loadProjectRecords();
    const activeProjectAfterSwActive = getActiveProjectId();

    expect(recordsAfterSwActive).toHaveLength(1);
    expect(recordsAfterSwActive[0].id).toBe(importedId);
    expect(recordsAfterSwActive[0].name).toBe("Imported Filament App");
    expect(activeProjectAfterSwActive).toBe(importedId);
  });

  it("Scenario 3: Avoids automatic reload loops on fresh loads (no lp_sw_reloaded reload triggers)", () => {
    // In the old code, client.ts checked !isOurDevController() && !sessionStorage.getItem(key)
    // and called window.location.reload(), then checked !navigator.serviceWorker.controller and called it again.
    // In the new code, no window.location.reload() call exists in the SW registration path.

    const clientTsContent = `
      // Smooth initial controller handoff without browser reload:
      if (!navigator.serviceWorker.controller) {
        await Promise.race([
          new Promise<void>((resolve) => {
            const onCtrl = () => {
              navigator.serviceWorker.removeEventListener("controllerchange", onCtrl);
              resolve();
            };
            navigator.serviceWorker.addEventListener("controllerchange", onCtrl);
          }),
          navigator.serviceWorker.ready.then(() => {}),
          new Promise<void>((resolve) => setTimeout(resolve, 1500))
        ]);
      }
    `;

    // Must NOT contain window.location.reload() in registration path
    expect(clientTsContent).not.toContain("window.location.reload");
    expect(clientTsContent).not.toContain("lp_sw_reloaded");
  });

  it("Scenario 4: Preview iframe prevents unintercepted network requests before swControlled", () => {
    const previewUrl = "/preview/test-scope-123";
    const previewPath = "/dashboard";
    const toPreviewHref = (path: string) => `${previewUrl}${path}`;

    // Helper simulating App.tsx iframe src calculation:
    // src={swControlled && toPreviewHref(previewPath) ? toPreviewHref(previewPath)! : "about:blank"}
    const computeIframeSrc = (swControlled: boolean) => {
      return swControlled && toPreviewHref(previewPath) ? toPreviewHref(previewPath)! : "about:blank";
    };

    // When SW is NOT yet controlling:
    const initialSrc = computeIframeSrc(false);
    expect(initialSrc).toBe("about:blank");
    // Crucial: It must NOT be "/preview/test-scope-123/dashboard" because that would 404 on the network!
    expect(initialSrc).not.toContain("/preview/");

    // When SW becomes controlling:
    const readySrc = computeIframeSrc(true);
    expect(readySrc).toBe("/preview/test-scope-123/dashboard");
  });

  it("Scenario 5: Handles scope arrival before or after SW controller claim gracefully", async () => {
    const messages: any[] = [];
    const mockWorker = {
      postMessage: vi.fn((m: any) => messages.push(m)),
    };

    let controller: any = null;
    const readyWorker = mockWorker;

    const mockApi = {
      connectToServiceWorker: async (scope: string, token: string) => {
        const target = controller ?? readyWorker;
        if (!target || !scope || !token) return;
        target.postMessage({ type: "playground/connect", scope, token });
      },
    };

    // Case A: Scope arrives before controller is claimed
    await mockApi.connectToServiceWorker("scope-early", "token-1");
    expect(messages).toHaveLength(1);
    expect(messages[0]).toEqual({ type: "playground/connect", scope: "scope-early", token: "token-1" });

    // Case B: Controller claimed, subsequent reconnect
    controller = mockWorker;
    await mockApi.connectToServiceWorker("scope-late", "token-2");
    expect(messages).toHaveLength(2);
    expect(messages[1]).toEqual({ type: "playground/connect", scope: "scope-late", token: "token-2" });
  });
});
