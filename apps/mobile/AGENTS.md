# Expo HAS CHANGED

Read the exact versioned docs at https://docs.expo.dev/versions/v54.0.0/ before writing any code.

Catatan proyek: app ini SENGAJA di luar npm workspaces (punya package-lock.json
sendiri) agar dependensi native React Native tidak tercampur hoisting dengan
apps/web. `@pos-kita/shared` terhubung via `file:../../packages/shared` dan
dipantau Metro lewat metro.config.js.
