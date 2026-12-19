---
name: Partloom
description: A Hebrew 3D print studio with a graphite work surface and warm orange controls.
colors:
  orange: "#ff985e"
  orange-hover: "#ffa066"
  cut: "#83eddb"
  cut-selected: "#173c3b"
  online: "#61d6a1"
  ink: "#21150e"
  bg: "#111418"
  panel: "#191d22"
  surface: "#222831"
  dock: "#1b2128"
  edge: "#39414b"
  field: "#12171c"
  strip: "#171b20"
  tile: "#222329"
  tile-selected: "#312822"
  line: "#323941"
  soft: "#b4bdc7"
  text: "#f4f6f8"
typography:
  headline: {fontFamily: "Heebo, Arial, sans-serif", fontSize: "2rem", fontWeight: 650, lineHeight: 1.3}
  model: {fontFamily: "Heebo, Arial, sans-serif", fontSize: "1.34rem", fontWeight: 610, lineHeight: 1.3}
  title: {fontFamily: "Heebo, Arial, sans-serif", fontSize: "1.17rem", fontWeight: 650, lineHeight: 1.3}
  inspector: {fontFamily: "Heebo, Arial, sans-serif", fontSize: "1.08rem", fontWeight: 650, lineHeight: 1.3}
  body: {fontFamily: "Heebo, Arial, sans-serif", fontSize: "15px", fontWeight: 400}
  label: {fontFamily: "Heebo, Arial, sans-serif", fontSize: "0.94rem", fontWeight: 500}
  tool: {fontFamily: "Heebo, Arial, sans-serif", fontSize: "0.91rem", fontWeight: 550}
  button: {fontFamily: "Heebo, Arial, sans-serif", fontSize: "15px", fontWeight: 550}
  export: {fontFamily: "Heebo, Arial, sans-serif", fontSize: "0.97rem", fontWeight: 550}
  primary: {fontFamily: "Heebo, Arial, sans-serif", fontSize: "0.97rem", fontWeight: 700}
rounded:
  field: "7px"
  tool: "8px"
  control: "9px"
  input: "10px"
  tile: "11px"
  dock: "13px"
  composer: "14px"
  dialog: "18px"
  circle: "50%"
spacing:
  tight: "4px"
  strip: "6px"
  control: "10px"
  parameter: "13px"
  gallery: "16px"
  row: "18px"
  gutter: "21px"
components:
  button-primary:
    backgroundColor: "{colors.orange}"
    textColor: "{colors.ink}"
    typography: "{typography.primary}"
    rounded: "{rounded.control}"
    height: "41px"
    padding: "0 17px"
  button-primary-hover:
    backgroundColor: "{colors.orange-hover}"
  button-outline:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.text}"
    typography: "{typography.export}"
    rounded: "{rounded.control}"
    height: "41px"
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
    backgroundColor: "{colors.field}"
    textColor: "{colors.text}"
    typography: "{typography.label}"
    rounded: "{rounded.field}"
    height: "31px"
    padding: "0 9px"
  swatch:
    rounded: "{rounded.circle}"
    size: "25px"
  model-tile:
    rounded: "{rounded.control}"
    padding: "5px 2px 6px"
  model-tile-selected:
    backgroundColor: "{colors.tile-selected}"
  toolbar:
    backgroundColor: "{colors.dock}"
    rounded: "{rounded.dock}"
    padding: "{spacing.tight}"
  toolbar-button:
    typography: "{typography.tool}"
    rounded: "{rounded.tool}"
    size: "36px"
  toolbar-cut-selected:
    backgroundColor: "{colors.cut-selected}"
    textColor: "{colors.cut}"
  cut-panel:
    backgroundColor: "{colors.dock}"
    rounded: "{rounded.composer}"
    padding: "6px 10px"
    width: "min(525px, calc(100% - 24px))"
  plane-grip:
    textColor: "{colors.cut}"
    rounded: "{rounded.circle}"
    size: "41px"
  composer:
    rounded: "{rounded.composer}"
    padding: "8px 15px 8px 9px"
---
# Design System: Partloom

## Overview

**Creative North Star: "The photographer’s turntable"**

The model occupies the brightest part of a graphite stage. A fading grid and a soft contact shadow make its orientation easy to read.

Compact Hebrew controls sit around the edges. A metric scale and a movable plane let the maker inspect the model from the current angle. The shelf shows the same geometry under the same lighting so a silhouette stays recognizable at thumbnail size.

**Key Characteristics:**
- A shaded model against a quiet grid
- Orange controls with distinct selection marks
- A cyan guide and grip on the selected clipping plane
- Right-to-left labels alongside left-to-right measurements

## Colors

**Primary.** Filament orange marks the main action, active navigation, dimension sliders and keyboard focus. The lighter hover color keeps dark ink legible. Pressed camera tools use a light orange symbol on warm graphite.

**Secondary.** Inspection cyan ties the active cut button to the plane, grip, depth slider and millimeter value. A mint dot accompanies the connected printer label.

**Neutrals.** Cool graphite panels sit above the page background. Recessed number fields contrast with raised controls. Fine lines divide work areas and a brighter edge separates the toolbar from the grid. Light text identifies controls and soft gray distinguishes units and timestamps.

**The Selection Rule.** Pair color with a visible mark for the current tab, model or swatch.

## Typography

Heebo covers Hebrew and Latin. Page headings are larger than model names, with section titles one step smaller. Compact inspector headings leave room for the values below. Use the medium weight for settings, the heavier button weight for primary actions and tabular figures for measurements. Explanatory paragraphs use a relaxed line height (1.65) and stop at 73ch.

**The Measurement Rule.** Keep dimensions, units and slider direction left to right inside the Hebrew interface.

## Layout

On wide screens, the header (59px) spans both columns. The right inspector takes 24vw (314–370px). Its settings scroll independently above the print and export actions. The optional work tabs (42px), stage and six evenly spaced thumbnails share the remaining column. On short desktops (805px high or less), place each thumbnail beside its name in a compact row (52px).

Keep the camera presets at the upper left and the model name and dimensions at the upper right. Center one horizontal toolbar above the request field or cut panel. The scale and axis controls flank it on wide screens and move above it at 1100px and below.

At 860px and below, navigation moves to a second row. The stage fills the space below the header and tabs, with a minimum height of 466px with tabs or 478px without. Use עריכה וייצוא to reach the settings and חזרה למודל to return. Stack values below labels in two columns, followed by finish, export and the scrolling shelf. Numeric inputs grow to 16px and swatches to 30px. At 545px and below, retain the zoom percentage and omit the plus and minus buttons. At 364px and below, narrow toolbar buttons and return swatches to 25px.

Expanded view fills the screen. In short landscape windows (500px high or less), move the cut panel to the right of the model and hide the scale and axes.

Catalog and queue pages center within 1120px. The catalog uses a fluid grid with a 165px minimum column width and switches to two columns on phones.

## Elevation & Depth

The stage brightens behind the object. Narrow borders separate fixed panels. Soft shadows lift the toolbar, plane grip and lower controls above the grid. Dialogs add a dark backdrop.

## Shapes

Small rounded rectangles frame values, buttons and shelf thumbnails. Larger curves enclose the toolbar, lower panels and dialogs. Swatches, slider handles, the plane grip and status dots are circular.

## Components

- **Actions.** Place the solid queue button above paired outlined STL and CAD downloads. Hover lightens the fill. Keyboard focus uses an orange outline (2px with a 3px offset). Honor reduced motion by removing transitions and the cut panel reveal.
- **Navigation.** Underline the selected label (3px). Keep labels when icons disappear on the narrowest screens.
- **Camera toolbar.** Group reset, pan and zoom to the left of a thin divider. Group grid, wireframe, transparency and חתך to its right. The zoom percentage fits the model at its current angle. The scale follows zoom and each axis label selects a view.
- **Clipping planes.** Replace the request field with two rows of controls. The first manages planes and orientation. The second pairs the depth slider and editable millimeter value with guide visibility and layer measurement. Show the selected plane as a translucent dashed outline with a line to its draggable grip. Arrow keys move the grip by 0.1 mm, or 1 mm with Shift. Closing the panel restores the whole model and returns focus to חתך.
- **Inspector.** Pair each slider with an editable value and its unit where applicable. Mark the selected swatch with a ring and check.
- **Model shelf.** Show rendered views on a shared background. Give the active tile a warm ground, fine copper edge and orange corner dot. The shelf heading toggles the strip.
- **Request field.** Keep attachment, reference search and send controls inside the field. Strengthen the border when the input has focus.

## Do's and Don'ts

- **Do** preserve the camera angle when adjusting a dimension.
- **Do** keep the clipping guide aligned with the model during pan, zoom and rotation.
- **Do** show printer connection state in words alongside the dot.
- **Don't** let a preview color change the interface accent.
- **Don't** mirror metric readouts when arranging Hebrew labels.
