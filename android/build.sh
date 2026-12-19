#!/bin/bash
# Run from any folder with the Android SDK, JDK 17 and zip on PATH.
set -eu
cd "$(dirname "$0")/.."
: "${ANDROID_HOME:?Set ANDROID_HOME}"
tools="$ANDROID_HOME/build-tools/35.0.0"
android="$ANDROID_HOME/platforms/android-35/android.jar"
dir=dist/android
out="$dir/Partloom-STL.apk"
mkdir -p "$dir/res/drawable-nodpi" "$dir/classes" "$dir/dex"
cp web/icon-192.png "$dir/res/drawable-nodpi/partloom.png"
"$tools/aapt2" compile --dir "$dir/res" -o "$dir/icons.zip"
"$tools/aapt2" link -o "$dir/app.apk" -I "$android" --manifest android/AndroidManifest.xml "$dir/icons.zip"
javac --release 8 -classpath "$android" -d "$dir/classes" android/OpenSTL.java
"$tools/d8" --min-api 26 --lib "$android" --output "$dir/dex" "$dir"/classes/io/akeyo/partloom/open/*.class
zip -qj "$dir/app.apk" "$dir/dex/classes.dex"
"$tools/zipalign" -f 4 "$dir/app.apk" "$dir/aligned.apk"
umask 077
keydir=${PARTLOOM_SIGNING_DIR:-.data/android}
mkdir -p "$keydir"
if [ ! -f "$keydir/open.p12" ]; then
  openssl rand -hex 32 > "$keydir/password"
  keytool -genkeypair -storetype PKCS12 -keystore "$keydir/open.p12" -alias partloom \
    -storepass:file "$keydir/password" -keyalg RSA -keysize 3072 -validity 10000 -dname "CN=Partloom STL"
fi
"$tools/apksigner" sign --ks "$keydir/open.p12" --ks-pass "file:$keydir/password" --out "$out" "$dir/aligned.apk"
"$tools/apksigner" verify --verbose "$out"
