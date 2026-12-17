/* global __dirname */
const { withAndroidStyles, XML } = require("expo/config-plugins");
const fs = require("node:fs/promises");
const path = require("node:path");
const palette = require("../src/shared/palette.json");

// Expo's default splash artwork is a placeholder. Match the screen background
// through Android's starting window and the switch to AppTheme in MainActivity.
async function configure(project, styles) {
  const res = path.join(project, "app/src/main/res");
  async function write(name, contents) {
    const file = path.join(res, name);
    await fs.mkdir(path.dirname(file), { recursive: true });
    if (await fs.readFile(file, "utf8").catch(() => null) !== contents) await fs.writeFile(file, contents);
  }
  for (const [dir, theme] of [["values", palette.light], ["values-night", palette.dark]]) {
    await write(dir + "/launch_surface.xml",
      `<resources><color name="launch_surface">${theme.screen}</color></resources>`);
  }
  // An explicit empty drawable prevents Android 12+ falling back to the launcher icon.
  await write("drawable/launch_empty.xml", `<shape xmlns:android="http://schemas.android.com/apk/res/android">
    <size android:width="1dp" android:height="1dp"/>
    <solid android:color="@android:color/transparent"/>
  </shape>`);
  function set(name, attr, value) {
    const theme = styles.resources.style.find(s => s.$.name === name);
    theme.item = (theme.item ?? []).filter(item => item.$.name !== attr);
    theme.item.push({ $: { name: attr }, _: value });
  }
  const launch = "Theme.App.SplashScreen";
  set("AppTheme", "android:windowBackground", "@color/launch_surface");
  set(launch, "android:windowBackground", "@color/launch_surface");
  set(launch, "android:windowSplashScreenBackground", "@color/launch_surface");
  set(launch, "android:windowSplashScreenAnimatedIcon", "@drawable/launch_empty");
}

module.exports = config => withAndroidStyles(config, async ctx => {
  await configure(ctx.modRequest.platformProjectRoot, ctx.modResults);
  return ctx;
});

// Existing USB builds reuse the generated native project without a full prebuild.
if (require.main === module) {
  const project = path.join(__dirname, "../android");
  const file = path.join(project, "app/src/main/res/values/styles.xml");
  XML.readXMLAsync({ path: file }).then(async xml => {
    await configure(project, xml);
    await XML.writeXMLAsync({ path: file, xml });
  });
}
