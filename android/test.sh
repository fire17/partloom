#!/bin/bash
# Only run on the disposable emulator in open-stl.yml.
set -eu
test "$(adb shell getprop ro.kernel.qemu | tr -d '\r')" = 1
adb install -r docs/Partloom-STL.apk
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
matches application/gzip bundle.stl.gz
adb shell cmd package query-activities --components -a android.intent.action.SEND -t application/zip | grep 'io.akeyo.partloom.open'

# A fresh emulator must be able to open these without contacting the workshop.
adb shell input keyevent 82
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
adb shell cmd connectivity airplane-mode enable
adb shell svc wifi disable
adb shell svc data disable
activity=io.akeyo.partloom.open/.OpenSTL
check_screen() {
  for i in 1 2 3 4; do
    adb shell uiautomator dump /data/local/tmp/opener.xml >/dev/null
    adb shell cat /data/local/tmp/opener.xml > "$tmp/view.xml"
    if grep -Fq "$1" "$tmp/view.xml" && grep -Fq "$2" "$tmp/view.xml"; then return 0; fi
    sleep 1
  done
  return 1
}
adb shell am force-stop io.akeyo.partloom.open
adb shell am start -W -a android.intent.action.VIEW -d content://example.test/shared/bad.stl \
  -t model/stl -n "$activity"
check_screen 'Unable to open model' 'STL'

# Exercise actual Android read grants, both Open with and Share.
stage_file() {
  # MediaStore can discard empty rows during its first scan after boot.
  # Read the exact bytes back before trying to grant a URI to the app.
  local attempt name row candidate
  for attempt in 1 2 3 4; do
    name="partloom-$$-$attempt-$(basename "$1")"
    adb shell content insert --uri content://media/external/file --bind _display_name:s:"$name" --bind mime_type:s:"$2"
    row=$(adb shell content query --uri content://media/external/file --projection _id:_display_name |
      tr -d '\r' | grep -F "_display_name=$name" | sed -E 's/.*_id=([0-9]+).*/\1/' | sort -rn | head -1)
    if [[ "$row" =~ ^[0-9]+$ ]]; then
      candidate=content://media/external/file/$row
      if adb shell content write --uri "$candidate" < "$1" &&
         adb exec-out content read --uri "$candidate" > "$tmp/readback" &&
         cmp "$1" "$tmp/readback"; then
        uri=$candidate
        return 0
      fi
    fi
    sleep 1
  done
  echo "Could not stage $1 in MediaStore" >&2
  return 1
}
open_model() {
  local uri mime="$2"
  stage_file "$1" "$mime"
  adb shell am force-stop io.akeyo.partloom.open
  if [ "$3" = SEND ]; then
    adb shell am start -W --grant-read-uri-permission -a android.intent.action.SEND -d "$uri" \
        --eu android.intent.extra.STREAM "$uri" -t "$mime" -n "$activity"
  else
    adb shell am start -W --grant-read-uri-permission -a android.intent.action.VIEW -d "$uri" -t "$mime" -n "$activity"
  fi
  check_screen "$4" "$5"
}
disk=samples/test-20x3-hole5.stl
cat > "$tmp/triangle.stl" <<'STL'
solid triangle
facet normal 0 0 1
outer loop
vertex -2 0 0
vertex 18 0 0
vertex 0 14 3
endloop
endfacet
endsolid triangle
STL
gzip -c "$tmp/triangle.stl" > "$tmp/triangle.stl.gz"
zip -qj "$tmp/one.zip" "$disk"
zip -qj "$tmp/two.zip" "$disk" "$tmp/triangle.stl"
open_model "$disk" model/stl VIEW '20 × 20 × 3 mm' 'Binary STL'
open_model "$tmp/triangle.stl.gz" application/gzip VIEW '20 × 14 × 3 mm' 'ASCII STL'
open_model "$tmp/one.zip" application/zip SEND '20 × 20 × 3 mm' 'Binary STL'
open_model "$tmp/two.zip" application/zip SEND 'Choose a model' 'triangle.stl'
