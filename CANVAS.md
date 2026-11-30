# PDF Canvas · COLite 0.20.0-alpha

Open a PDF and click **Canvas** in the floating bottom toolbar. Canvas requests
Editing mode through the existing editor UI, respecting document restrictions.
For an original PDF page, click **Edit page objects** once. This uses the
engine's existing native object recognition; it does not rasterize the page.
Newly inserted drawing objects participate in the same selection and geometry
service. Switch Canvas off to use the editor's existing insertion and annotation
tools, then switch it back on.

Click to select; Shift-click toggles selection. Drag an empty part of the page
to select mixed objects. Drag an object to move it, use the eight square handles
to resize, and the round handle to rotate. Shift or **Keep ratio** preserves
aspect ratio; Shift while rotating uses 15-degree increments. Double-click text
to enter the native text editor, and press Escape to return to Canvas.

Command/Ctrl-C and V use a session clipboard that retains copied objects even
if the source is later deleted. Command/Ctrl-D duplicates with a 3 mm offset.
Delete removes selected objects; arrow keys move by 1 point, or 10 points with
Shift. Command/Ctrl-Z and Shift-Z use the engine's undo/redo history. One pointer
drag, resize or rotation creates one native transaction; pointer movement only
updates the UI preview, without regenerating the PDF page. Escape cancels a
pending transform.

**Objects** contains X, Y, width and height in millimetres, rotation in degrees,
image replacement and crop percentages (left, top, right, bottom). Replacement
supports fit/fill and preserves the instance's frame and rotation; only that
instance's fill changes. Layer controls move objects front/back or one step at
a time. Grouping and locking are workspace metadata, separate from PDF content.
Locked objects remain selectable from the object list so they can be unlocked.
The native property-lock check also respects these locks in this editing session.

**Align** aligns relative to the selection or page. A single object aligns to
the page. Distribution requires at least three objects and equalizes the empty
gaps between their rotated bounding boxes, leaving the outermost objects fixed.

**Settings** controls snapping, millimetre margins, rulers and manual guides.
Snapping uses a six CSS-pixel entry threshold and a nine-pixel release threshold
for a held target, independent of page zoom. X and Y snap independently to page
edges/centres, margins, manual guides, nearby object edges/centres and equal-gap
positions. Resize supports edge and matching-size snaps. Hold Alt/Option to
bypass snapping. Alignment/spacing guides disappear on release; manual guides
remain until hidden or deleted. Drag from either ruler to create a guide; drag
a guide back into a ruler or outside the viewport to delete it.

All controls, guides, previews and selection frames are DOM/SVG editor UI. They
are never included in the engine's PDF save stream. Accent/background/text
colours reuse the editor theme variables. New labels have English, Simplified
Chinese, Traditional Chinese, Japanese and Korean versions; other locales use
English labels while retaining the editor's existing translation support.

## Architecture

- `src/pdf-canvas/geometry.js`: deterministic, dependency-free bounds, selection
  geometry, resizing, snapping, alignment and distribution. No browser APIs.
- `service.js`: session/version-scoped object enumeration, batch transformations,
  image edits and native history transactions. Exposed inside the PDF editor
  as `window.COLiteCanvas`. `list()` supplies the current session and revision;
  `apply(changes, snapshot)` rejects stale snapshots before changing anything.
- `ui.js` and `canvas.css`: canvas interaction, transient previews, contextual
  controls, smart guides, rulers and workspace state. Coordinates use the
  engine's page transform and explicit point/mm conversion, including rotations.
- `pdf-worker.cjs`: the same shipped PDF scanner supplies CLI/MCP object
  enumeration. `colite pdf objects file.pdf --pages 1 --json` and MCP
  `pdf_objects` return types, text and geometry. IDs contain the file SHA-256,
  one-based page and scan index. They are not interchangeable with GUI session IDs.

Production and development staging scripts include the module; Cargo explicitly
tracks its embedded assets. No new product runtime or npm dependency is added.

## Current limits

The existing engine edits original content by reconstructing the **current
page** as native recognized drawings. It does not expose lossless edits to
arbitrary original PDF content operators. Untouched pages retain their original
content. The edited page can acquire different text runs, font/resource encoding,
clipping or transparency behaviour; this release cannot promise universal
lossless editing of complex PDFs. Review an important converted page before
saving. Recognition is a separate undoable action. Canvas refuses scanner output
with unsupported top-level objects instead of silently dropping those objects.
Annotations/forms and complex groups/tables/charts remain in their native tools;
Canvas transforms only top-level shapes/text and images with supported geometry.

Smart snapping uses rotated bounding boxes during movement. Edge/size snapping
while resizing an already rotated individual object is disabled; its local-axis
resize remains available. Multi-object selections containing rotated objects
resize proportionally, since arbitrary anisotropic scaling would require shear.
Previews are translucent cached object images over the unchanged page until
commit; this is UI-only rendering, never the exported page content.

Workspace groups, locks and manual guides last for the editing session and do
not persist through closing/reopening. Their metadata changes do not add PDF undo
records. Clipboard contents remain local to the current session. CLI/MCP object
enumeration is read-only: native transformations and image replacement currently
run through the GUI's reusable session service, not a headless write API.

## Verification

The fixture from `scripts/make-canvas-fixture.py` contains original embedded-font
text, vector rectangles and two instances of one shared image resource, across
five pages including 90/180/270-degree rotations. The production SDK is exercised
by `scripts/test-canvas-editor.cjs`, not mocked drawing objects. The shipped x2t
applies its binary change stream in `scripts/verify-canvas-save.py`; the latter
checks selectable text, image streams, untouched-page content/image bytes and
pixel-identical untouched-page renders. Geometry tests cover zoom-invariant
thresholds, hysteresis, equal gaps, rotated bounds and proportional resizing.

Local evidence is retained in `outputs/canvas-verification/`. See
[CANVAS-VALIDATION.md](CANVAS-VALIDATION.md) for the final installed-build results.
