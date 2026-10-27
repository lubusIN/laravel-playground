import type { MountHandler } from "@php-wasm/universal";

export type IdbfsMount = {
  handler: MountHandler;
  sync: (populate: boolean) => Promise<void>;
};

export function createIdbfsMount(): IdbfsMount {
  let FSRef: any | undefined;
  let mountPointRef: string | undefined;

  const handler: MountHandler = (_php, FS, vfsMountPoint) => {
    FSRef = FS;
    mountPointRef = vfsMountPoint;
    FS.mkdirTree(vfsMountPoint);
    FS.mount(FS.filesystems.IDBFS, {}, vfsMountPoint);
    return () => {
      try {
        FS.unmount(vfsMountPoint);
      } catch {
        // ignore
      }
    };
  };

  const sync = (populate: boolean) =>
    new Promise<void>((resolve, reject) => {
      if (!FSRef || !mountPointRef) {
        reject(new Error("IDBFS not mounted yet"));
        return;
      }
      FSRef.syncfs(populate, (err: unknown) => {
        if (err) reject(err);
        else resolve();
      });
    });

  return { handler, sync };
}

