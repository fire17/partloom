# Partloom STL 2.2 for Android

[Download the signed APK](https://3d.akeyo.io/Partloom-STL.apk) and open it on Android 8 or later. If you received the app in a ZIP, extract the APK first. It has its own launcher icon and uses Android views and OpenGL ES. It can upgrade the original Partloom STL file opener in place. No browser installation is required.

## Open a model

- Tap an STL in your file manager. Choose **Partloom STL**, then **Always** if Android offers it. Some file managers hide the filename and report a generic content type. Use **Share → Partloom STL** or **Open → Browse files** in the app in that case.
- Open binary or ASCII STL files, including gzip-compressed models and ZIP archives. Use **Share** or the app's file picker for ZIP. Select a model when the archive has more than one STL. Tap the model title to switch.
- Drag to rotate, pinch to zoom, move two fingers to pan and double-tap to reset. Use **X-ray** for transparency or **Section** to cut the model in its current view. Drag the turquoise grip along the normal, move the slider or tap the millimetre value for an exact position. Change Z to X, Y or View to define a new orientation. **Flip** reverses the hidden side. Use **+** to add up to four planes and tap the plane name to switch. Tap **Section** again to show the complete model. Dimensions assume millimetres.
- **Save** writes the original geometry as STL or ZIP. Display settings do not change the exported mesh. The viewer keeps the last successfully opened model in private app storage for offline use.
- The app accepts up to 32 MiB per input and per expanded STL, 500,000 triangles and 512 entries per ZIP.

## Genie Link

Choose **With Sculta** when sending a new design or revision. The engine runs on the workshop server. Sculta results open in the same native viewer with section planes and STL export. The switch is remembered on this device. A revision initially follows the original job’s engine.

The app connects to the workshop in `docs/room.json` with its own device identity. **Work** lists active and finished designs. Select one to see progress and load available previews or the final STL. Tap **＋** for a separate request. Select **Continue this design** to edit a result from the workshop. A local STL stays on the device when you send a text request. Genie needs connectivity and a running workshop. Advanced CAD editing, motion checks and print preparation remain in [Studio](https://3d.akeyo.io/).

## Build and test

Install JDK 17, Node 24, Python 3, curl, zip, OpenSSL, Android SDK Platform 35 and Build Tools 35.0.0. Set `ANDROID_HOME` to the SDK directory. Run `android/build.sh` at the repository root. The build checks downloaded dependencies against `android/dependencies.sha256` and writes `dist/android/Partloom-STL.apk`.

The first build generates a private key under `.data/android/` or `PARTLOOM_SIGNING_DIR`. Keep that folder private and backed up for updates. An APK signed with a new key cannot update an installed release.

The Android workflow verifies the published signature, compares the manifest with a fresh build and runs `android/test.sh` on a disposable Android 15 emulator. The test disables emulator connectivity and exercises Android file grants, offline parsing, invalid input and archive selection.

## Dependencies

The app uses [iroh](https://github.com/n0-computer/iroh-ffi) 1.1.0, [JNA](https://github.com/java-native-access/jna) 5.15.0, [Kotlin](https://github.com/JetBrains/kotlin) 2.2.21, [coroutines](https://github.com/Kotlin/kotlinx.coroutines) 1.9.0 and [JetBrains annotations](https://github.com/JetBrains/java-annotations) 13.0. These components are available under the [Apache License 2.0](https://www.apache.org/licenses/LICENSE-2.0).
