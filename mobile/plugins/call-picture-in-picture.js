const { withAndroidManifest, AndroidConfig } = require("expo/config-plugins");

module.exports = config => withAndroidManifest(config, context => {
  const activity = AndroidConfig.Manifest.getMainActivityOrThrow(context.modResults);
  activity.$["android:supportsPictureInPicture"] = "true";
  return context;
});
