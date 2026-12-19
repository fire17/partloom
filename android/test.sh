#!/bin/bash
# Only run on the disposable emulator in open-stl.yml.
set -eu
test "$(adb shell getprop ro.kernel.qemu | tr -d '\r')" = 1
adb install docs/Partloom-STL.apk
matches() {
  adb shell cmd package query-activities --components -a android.intent.action.VIEW \
    -c android.intent.category.DEFAULT -t "$1" -d "content://example.test/shared/$2" | grep 'io.akeyo.partloom.open'
}
matches model/stl 441
matches application/sla model.stl
matches application/octet-stream model.STL
matches application/octet-stream gear.v3.stl
if matches application/pdf unrelated.pdf; then exit 1; fi
if matches application/octet-stream unrelated.zip; then exit 1; fi
adb shell input keyevent 82
adb shell am start -W -a android.intent.action.VIEW -d content://example.test/shared/bad.stl \
  -t model/stl -n io.akeyo.partloom.open/.OpenSTL
sleep 2
adb shell uiautomator dump /data/local/tmp/opener.xml
adb shell cat /data/local/tmp/opener.xml | grep -q 'Choose one readable'
# Real provider and temporary URI read grant. No Chrome WebAPK in this image.
adb shell input keyevent 4
adb shell content insert --uri content://media/external/file --bind _display_name:s:partloom.stl --bind mime_type:s:model/stl
row=$(adb shell content query --uri content://media/external/file --projection _id:_display_name | grep partloom.stl | head -1)
uri=content://media/external/file/$(echo "$row" | sed -E 's/.*_id=([0-9]+).*/\1/')
adb shell content write --uri "$uri" < samples/test-20x3-hole5.stl
adb shell am start -W --grant-read-uri-permission -a android.intent.action.VIEW -d "$uri" \
  -t model/stl -n io.akeyo.partloom.open/.OpenSTL
sleep 2
adb shell uiautomator dump /data/local/tmp/opener.xml
adb shell cat /data/local/tmp/opener.xml | grep -q 'Install Partloom from Chrome'
