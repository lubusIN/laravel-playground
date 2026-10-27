# Updating Laravel base image

1. Update the Laravel version constraint in `tools/build-base-image/build-base-image.mjs`.
2. Rebuild:
   ```sh
   pnpm base-image
   ```
3. Commit the updated build script (do not commit `rootfs.zip` by default).

