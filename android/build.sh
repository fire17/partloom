#!/bin/bash
# Self-contained CLI build. No Gradle daemon or web build is required.
set -eu
cd "$(dirname "$0")/.."
: "${ANDROID_HOME:?Set ANDROID_HOME}"
tools="$ANDROID_HOME/build-tools/35.0.0"
android="$ANDROID_HOME/platforms/android-35/android.jar"
dir=dist/android
out="$dir/Partloom-STL.apk"
python3 android/deps.py
rm -rf "$dir/classes" "$dir/dex" "$dir/assets" "$dir/res"
mkdir -p "$dir/res/drawable-nodpi" "$dir/classes" "$dir/dex" "$dir/assets"
cp web/icon-192.png "$dir/res/drawable-nodpi/partloom.png"
cp docs/room.json "$dir/assets/"
node android/sample.mjs
"$tools/aapt2" compile --dir "$dir/res" -o "$dir/icons.zip"
"$tools/aapt2" link -o "$dir/app.apk" -I "$android" -A "$dir/assets" --manifest android/AndroidManifest.xml "$dir/icons.zip"
cp="$android"
for lib in "$dir"/lib/runtime/*.jar; do cp="$cp:$lib";done
if test -f android/Mesh.java; then javac --release 8 -classpath "$cp" -d "$dir/classes" android/*.java; fi
java -cp "$dir/lib/compiler/*" org.jetbrains.kotlin.cli.jvm.K2JVMCompiler -no-stdlib -no-reflect -no-jdk \
  -classpath "$cp:$dir/classes" -jvm-target 1.8 -d "$dir/classes" android/*.kt
jar cf "$dir/code.jar" -C "$dir/classes" .
java -cp "$dir/lib/r8.jar" com.android.tools.r8.D8 --min-api 26 --lib "$android" --output "$dir/dex" "$dir/code.jar" "$dir"/lib/runtime/*.jar
zip -qj "$dir/app.apk" "$dir"/dex/*.dex
(cd "$dir/lib" && zip -q9r ../app.apk lib)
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
