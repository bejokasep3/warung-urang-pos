const { getDefaultConfig } = require("expo/metro-config");
const path = require("path");

const config = getDefaultConfig(__dirname);

// @pos-kita/shared di-symlink dari luar folder app (npm file:) —
// pastikan Metro ikut memantau dan mentranspile source TS-nya.
config.watchFolders = [
  ...(config.watchFolders ?? []),
  path.resolve(__dirname, "../../packages/shared"),
];

module.exports = config;
