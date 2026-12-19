# Partloom STL for Android

Install [Partloom Studio](https://3d.akeyo.io/) from Chrome first. The installed web app handles sharing directly. For Android's **Open with** menu, the optional [Partloom STL APK](https://3d.akeyo.io/Partloom-STL.apk) adds a file association. It has no launcher icon. Select it when opening an STL and choose **Always** if offered. Only Android and the user can set this preference. Some file managers supply a generic content URI with no filename or STL MIME type. In those cases choose **Share → Partloom**.

The opener checks the filename and size, then hands off a read grant for that single file to the installed Chrome WebAPK. It checks the package, installer, manifest and share action. Other installations require choosing the target explicitly in the share sheet. The helper has no storage or network permissions. The web app parses the geometry locally. Reinstall the web app if Chrome created only a bookmark.

## Building

Use JDK 17, Android SDK Platform 35, Build Tools 35.0.0, zip and OpenSSL. Set ANDROID_HOME to the SDK directory and run `android/build.sh`. The output is `dist/android/Partloom-STL.apk`. The first build generates a private key under `.data/android/` or PARTLOOM_SIGNING_DIR. Keep that folder private and backed up to sign updates. Running the build on another machine with a new key produces a separate signing identity.

The Android workflow checks the deployed APK's signature, compares its manifest with a fresh build and runs file association checks on a disposable emulator.
