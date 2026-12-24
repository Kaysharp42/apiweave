// `npm run build`: a development build of this checkout, with an identity of its
// own so that no file, installer or registry entry it makes is the installed
// app's. Its profile folder is compiled in by esbuild.config.cjs.
const { build } = require("./package.json")

module.exports = {
  ...build,
  appId: "com.kaysharp.apiweave.dev",
  productName: "APIWeave Dev",
  // The installer names its folder after the package, not the product.
  extraMetadata: { name: "apiweave-dev" },
  publish: null,
}
