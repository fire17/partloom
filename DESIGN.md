---
name: Partloom
description: A Hebrew 3D print studio with a graphite work surface and warm orange controls.
colors:
  orange: "#ff8b4a"
  orange-hover: "#ffa066"
  ink: "#21150e"
  bg: "#141518"
  panel: "#1b1c20"
  surface: "#25262c"
  tile: "#222329"
  tile-selected: "#302622"
  line: "#33353b"
  soft: "#aaaeb8"
  text: "#f3f3f5"
  online: "#61d6a1"
typography:
  headline: {fontFamily: "Heebo, Arial, sans-serif", fontSize: "2rem", fontWeight: 650, lineHeight: 1.3}
  model: {fontFamily: "Heebo, Arial, sans-serif", fontSize: "1.57rem", fontWeight: 650, lineHeight: 1.3}
  title: {fontFamily: "Heebo, Arial, sans-serif", fontSize: "1.17rem", fontWeight: 650, lineHeight: 1.3}
  body: {fontFamily: "Heebo, Arial, sans-serif", fontSize: "15px", fontWeight: 400}
  label: {fontFamily: "Heebo, Arial, sans-serif", fontSize: "15px", fontWeight: 500}
  button: {fontFamily: "Heebo, Arial, sans-serif", fontSize: "15px", fontWeight: 550}
  primary: {fontFamily: "Heebo, Arial, sans-serif", fontSize: "15px", fontWeight: 700}
rounded:
  field: "7px"
  control: "9px"
  input: "10px"
  tile: "11px"
  composer: "16px"
  dialog: "18px"
  circle: "50%"
spacing:
  tight: "6px"
  control: "10px"
  strip: "12px"
  gallery: "16px"
  row: "18px"
  gutter: "26px"
components:
  button-primary:
    backgroundColor: "{colors.orange}"
    textColor: "{colors.ink}"
    typography: "{typography.primary}"
    rounded: "{rounded.control}"
    padding: "0 17px"
  button-primary-hover:
    backgroundColor: "{colors.orange-hover}"
  button-outline:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.text}"
    typography: "{typography.button}"
    rounded: "{rounded.control}"
    padding: "0 17px"
  button-square:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.text}"
    rounded: "{rounded.control}"
    size: "38px"
  navigation-selected:
    textColor: "{colors.orange}"
    typography: "{typography.button}"
  search:
    backgroundColor: "{colors.tile}"
    textColor: "{colors.text}"
    rounded: "{rounded.input}"
    padding: "12px 15px"
  measurement:
    typography: "{typography.label}"
    rounded: "{rounded.field}"
    height: "33px"
    padding: "0 9px"
  swatch:
    rounded: "{rounded.circle}"
    width: "clamp(24px, 1.95vw, 31px)"
  model-tile:
    backgroundColor: "{colors.tile}"
    rounded: "{rounded.tile}"
    padding: "8px 6px"
  model-tile-selected:
    backgroundColor: "{colors.tile-selected}"
  composer:
    rounded: "{rounded.composer}"
    padding: "8px 15px 8px 9px"
---
# Design System: Partloom

## Overview

**Creative North Star: "The photographer’s turntable"**

The model occupies the brightest part of a graphite stage. A fading grid and a soft contact shadow make its orientation easy to read.

Compact Hebrew controls sit around the edges. The shelf shows the same geometry under the same lighting so a silhouette stays recognizable at thumbnail size.

**Key Characteristics:**
- A shaded model against a quiet grid
- Orange controls with distinct selection marks
- Right-to-left labels alongside left-to-right measurements

## Colors

**Primary.** Filament orange marks the main action, active tools, slider progress and keyboard focus. The lighter hover color keeps dark ink legible. A mint dot accompanies the connected printer label.

**Neutrals.** Graphite panels sit above the page background. Fine lines separate work areas. Light text identifies controls and soft gray distinguishes units and timestamps.

**The Selection Rule.** Pair color with a visible mark for the current tab, model or swatch.

## Typography

Heebo covers Hebrew and Latin. Page headings are larger than model names, with section titles one step smaller. Use the medium weight for settings, the heavier button weight for primary actions and tabular figures for measurements. Explanatory paragraphs use a relaxed line height (1.65) and stop at 73ch.

**The Measurement Rule.** Keep dimensions, units and slider direction left to right inside the Hebrew interface.

## Layout

On wide screens the inspector occupies the right column (310–380px). The stage fills the remaining width above six evenly spaced thumbnails. At 860px and below, navigation moves to a second row. Stack the stage, two-column settings and horizontally scrolling shelf in that order. At 370px and below, place values under their labels.

Catalog and queue pages center within 1120px. The catalog uses a fluid grid with a 165px minimum column width and switches to two columns on phones.

## Elevation & Depth

The stage brightens behind the object. Narrow borders separate fixed panels. Soft shadows lift the camera tools and request field above the grid. Dialogs add a dark backdrop.

## Shapes

Small rounded rectangles frame values and buttons. Larger curves enclose thumbnails, the request field and dialogs. Swatches, slider handles and status dots are circular.

## Components

- **Actions.** Pair a solid queue button with an outlined download button. Hover lightens the fill. Keyboard focus uses an orange outline (2px with a 3px offset). Honor reduced motion by removing transitions.
- **Navigation.** Underline the selected label (3px). Keep labels when icons disappear on the narrowest screens.
- **Inspector.** Pair each slider with an editable value and its unit where applicable. Mark the selected swatch with a ring and check.
- **Model shelf.** Center each rendered view above its name. Give the active tile a warm ground, orange edge and corner dot.
- **Request field.** Keep the attachment and send controls inside the field. Strengthen the border when the input has focus.

## Do's and Don'ts

- **Do** preserve the camera angle when adjusting a dimension.
- **Do** show printer connection state in words alongside the dot.
- **Don't** let a preview color change the interface accent.
- **Don't** mirror metric readouts when arranging Hebrew labels.
