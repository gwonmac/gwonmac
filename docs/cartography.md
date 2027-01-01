# Cartography

GWonMac has three independent native-map layers:

- **Cartography grid** draws Guild Wars' fixed 32×32 map-unit exploration cells
  only where exploration remains on the Mission Map and World Map. **Markers on
  Compass** includes the Compass
  only when explicitly enabled. It defaults to off, including existing profiles
  that do not yet have this preference.
- **Walkable terrain** shades the current instance's certified pathing geometry
  on the Compass and Mission Map while preserving the native map artwork.
- **Compass ranges** draws the standard Shout, Cast, Spirit, and Ext. Spirit
  distances around the player. The native Compass edge already represents
  Compass range, so the overlay does not repeat it. Choose distinct colors or
  a high-contrast monochrome treatment from the Compass menu or Maps settings.

The layers can be enabled separately. Cartographer, Synthwave, and Monochrome
styles are included. **Customize style** creates an editable copy of a built-in
style. **Terrain border thickness** is available beside the main controls for
both built-in and custom styles; 0 hides the border. Changing a built-in style
creates a custom copy automatically. Custom colors, line patterns, widths, and
cell markers can be copied and
imported as versioned text. Each color has a picker and a six-digit hex field.
Opacity and line width have a slider and a numeric field. Slider values preview
while dragging and save on release. Saved changes update every open game window
without a reload when Tools and a map Feature are active.

The map engine in this folder draws for four Features, each with its own switch:
Exploration grid (`cartographyGridEnabled`, this folder's manifest), Walking
route (`cartographyRouteEnabled`, `app/features/walking-route/`), Compass ranges
(`compassRangeIndicatorsEnabled`, `app/features/compass-ranges/`) and the Elite
Skill Planner (`eliteSkillsEnabled`, `app/features/elite-skills/`). Each one
declares `uses: ["cartography"]`; the engine runs while any of them is on
(`shared/map-features.ts`). Below, "Maps" means that engine.

A Core launch installs no Maps or Compass native hooks, imports no Maps renderer
implementation, and exposes no Maps IPC. Tools mode installs the certified hooks;
the map Features' switches then control live activity. Turning Tools off stops activity
immediately; restart the application to load the Core client without those hooks.
The game host reaches Maps through one entry,
`app/features/cartography/renderer/host.ts`, once the official client is
instantiated; the host reads the switches through the map Features' manifests. Elite
Skills on the native maps run as the `cartography` companion part.

Maps follows its manifest's region rule, PvE only. While the live play region
is PvP or unknown, every Maps surface hides: the map overlays, the Compass
terrain and reveal range, the range rings, the Compass dock, and the
Elite Skills markers. The settings stay as they are, and the surfaces return
when the region is PvE again. The region is the one every PvE feature reads:
when the `cartography` companion part activates, it hands the Maps stage a
reader of its policy source's live play region, and `featureRegionAllowsRequest`
applies the manifest rule. The part removes the reader with its presentation.
Without a reader (before activation, after disposal, or when no companion is
certified) the region is unknown and Maps stays hidden.

Map settings remain available in the plain game. Each page explains how to
enable its Feature and whether an application restart is needed. An illustrative
preview shows the selected colors, border, and remaining markers without a game
session. Inspection outlines and Compass inspection options are disclosed
separately. **Use Cartographer defaults** selects the built-in style without
deleting custom styles. Deletion requires confirmation with the style name.

Failed saves remain visibly unsaved. **Retry** repeats the intended change;
**Revert** restores the confirmed settings. Other edits are blocked until
the player resolves the failure, preventing a stale whole-preset overwrite.

## One evidence pipeline

The client provides a continent-wide exploration bitmap. A compact GWToolbox++
mask estimates which cells can award exploration somewhere. These form an
independent continent partition:

```text
explored creditable = explored AND creditable
remaining estimate  = NOT explored AND creditable
```

The current instance adds exact, live evidence:

```text
actionable now = remaining estimate AND currently reachable
```

GWonMac remembers the revealable-cell mask for each visited map. It does not
store the number shown on the World Map. The current exploration bitmap always
recalculates that number.

For a grouped World Map number, evidence has this priority:

1. Use live current-map cells when that map overlaps the group.
2. Otherwise, use remembered visited-map cells when they overlap the group.
3. Otherwise, use the continent-wide estimate.

A proven zero hides the group. It does not fall back to a larger estimate. For
example, live map evidence can replace an estimated `12` with actionable `2`.
After both cells are explored, the number disappears. After travel or restart,
the remembered `2` remains the basis for the lighter non-current number.

The default visual language is:

- explored cells: no exploration artwork;
- hollow amber: an unexplored continent candidate;
- solid orange: confirmed actionable in the loaded instance; and
- no grey marker.

Continent progress remains visible if current pathing is unavailable. Missing
Compass or map-window projection hides only that surface. Amber is an estimate,
not proof that the current instance can reach a cell. Existing marker shapes and
colors distinguish live evidence from estimates; no permanent lattice or
explored-area tint covers the map.

## Map presentation

Guild Wars exposes separate native contexts for the close-up Mission Map and
the continent-scale World Map. GWonMac certifies each context independently.
Both surfaces consume the same continent state and global grid phase. A failure
on either map hides only that surface.

Continent progress and guidance cover Tyria, Pre-Searing, Cantha, and Elona.
The Battle Isles, Realm of Torment, dungeons, and other maps outside a campaign
world map keep the local walkable-terrain layer but hide global exploration
guidance. The Exploration grid's dock section stays and says that this area
has no exploration progress. Settings remain intact and apply again automatically
after travel to a fully supported area.

The World Map projection comes from a complete native event context.
Unrelated or incomplete events leave the last complete projection intact.
Each presentation read also checks the certified native display flag, which
clears before the close fade starts. Closing withdraws all World Map overlays;
reopening requires another complete projection. Mission Map and Compass
readings reject hidden frames and frames that are being destroyed.

At 18 pixels or more per cell, the map draws individual amber diamonds and
orange actionable markers. At 8–18 pixels it groups the global grid into 4×4
clusters. Below 8 pixels it uses 16×16 clusters. Cluster origins are fixed to
the global grid, so they do not jump during pan, resize, or travel. Unreadable
progress hides below the minimum safe scale. Large cached tiles use clusters
when individual markers exceed the drawing budget, so resizing does not erase
remaining guidance.

The detailed walkability veil is shown on the Compass and Mission Map. It
darkens the area outside walkable terrain while leaving the interior clear,
with the chosen boundary color. The continent-scale view keeps remaining
markers and clusters. Explored cells are clear on every map.

**Reveal range** selects Off, Normal 3×3, or Bird's Eye 7×7. Set it in Maps
settings or with **Reach** in the in-game Cartography panel. When it is on, the
Mission Map and World Map draw a reach guide:

- Each cell where the reveal square touches a remaining marker receives a tint.
  A stronger tint means that standing there reveals more remaining cells.
- A faint lattice inside the tinted area lets the player count cells.
- A thin outline in the lattice color marks the edge of the reach. Cells outside
  it reveal nothing and stay clear.

The guide disappears with the last marker in an area. At clustered zoom levels,
only the tint and outline remain. The Compass does not draw the guide; it shows
the range around the player instead. Cyan and magenta stay reserved for hover
inspection, so a thick range square always means a hover.

Hold Shift while hovering the map window to inspect the normal 3×3 reveal
range. Hold Option+Shift for Bird's Eye 7×7 inspection. A badge on the corner of the range
shows how many remaining cells standing in the hovered cell reveals. The diamond is the
default marker; custom styles can select corner brackets, crosses, stipple, or
hatching.

The Compass stays local and precise. It uses the same fixed grid, live terrain,
exploration, and actionable state, but does not draw continent clusters or the
continent tint. It works before the map window is opened.

Terrain, remaining markers, and ranges are composed inside their owning native
maps. Compass terrain and markers share a native Canvas texture; ranges have a
separate retained mesh. Mission and World Map bitmap quads draw after their
native background and before foreground icons. [Elite skills](elite-skills.md#map-markers)
markers use the same native owner and draw after these layers. Native matrices and clipping
control continuous motion and coverage by later panels and tooltips. The old
positioned browser drawing surfaces are removed. Menus and tooltips remain
application UI. Compass and Mission Map share the inverse-veil painter.

The Compass caches one nearby terrain texture. It repaints when the map, terrain
tile, style, opacity, or interface scale changes. Movement within a tile and
camera rotation update only native mesh coordinates. Optional Compass inspection
repaints when its selected player cell changes; it does not follow every subcell
movement in the CPU painter. The texture has a fixed
size limit, and its input buffer is released after the native copy.
The Canvas owns its mesh and model. The game can still hold that model in
its render queue after the Canvas closes, so the model is never freed or
written while it is queued: closing detaches it at once, and a later frame
frees it when the queue and graphics phase allow. A new Canvas waits for that
release and then retries. Each native update publishes the Compass camera and
rectangle first, because the host sizes the first terrain tile from them.
Missing native support or stale map identity hides Compass terrain without changing settings.
Stationary Compass geometry is reused; range geometry changes only with its
Canvas rectangle or artwork, not camera motion.

Client updates require one coherent surface certificate and memory layout,
which `cartography-layout-proof.ts` derives from the client bytes: the roots
from the character, region, and observation proofs, each surface owner from a
reviewed body (exactly, or by relocation identity on a relink), and each
callback slot from the active table. The transform derives the layout again,
refuses roots that differ from the verifier's, and publishes the context root
and agent array in the `cartography_manifest` custom section. The derived
client's layout identifier is a 31-bit hash of both roots, so the observer,
the kernel diagnostics, and evidence exports name the layout without carrying a
native address.
The reachability kernel holds no layout of its own. On the first classification
the loader installs the manifest's roots under that identifier; with no exact
manifest the kernel stays off and the rest of Maps runs.
The kernel accepts one install per instance, checks both roots for alignment
and bounds, and answers any other layout identifier as an ambiguous layout. Its
offline tests install each retained client's roots, populate only that
layout's globals, and execute the compiled kernel.
A successful Enhancement proof does not prove these separate Maps boundaries.

Textures are published from the application's animation frame. It can fire while
the client is suspended inside its own frame, also while it flushes its graphics queue.
Creating or retexturing a model can start another flush, which asserts
`m_queueFlushing == GR_QUEUES` in `GrDev.cpp`. Every publisher first checks the
certified current device and queue phase, including before its first upload.
A missing device or an active flush reports busy without changing native state.
The host keeps the current artwork and retries on a later frame.

The queue check alone is not enough, because withdrawing artwork also changes
native state. A Compass hide, a HUD reset, and a HUD label change each empty the
client's list of cached draws. The client walks that list while it draws, and it
can suspend inside the walk. If the list is emptied in that gap, the client
aborts with `index < m_count` (`Array.h:587`) when it continues.
[`client-frame.ts`](../app/renderer/client-frame.ts) therefore holds these calls
back until the client's frame has ended. `client-exit.ts` drives the main loop
and reports the start and end of each run. Compass and map publishes wait for the next
update; withdrawals and HUD changes run once, right after the frame. After an
abort nothing runs. `tests/client-artifact/native-frame-draw-list.test.ts` shows
the abort with the client's own functions.

Map publishes and withdrawals follow the same rule for a second reason. A publish
flushes the client's graphics queue. In the middle of a frame that queue can hold
draws whose textures are still on disk. The client may wait for the file, because
its main loop runs as a promise. A plain call from our code may not: the browser
refuses it, the flush stops halfway, and the client's next flush fails its check
`m_queueFlushing == GR_QUEUES`.

The client's own browser callbacks need no such rule. Mouse, key, touch, wheel and
focus handlers only add a record to the input queue, which the main loop reads.

Guild Wars asserts `m_renderRefCount == 0` in
`GrModel.cpp` when a retained model is retextured while its renderer still
holds it, and that assertion aborts the client. Every Compass and map publish
therefore reads the same native field first. While it is held, the publish
reports busy, changes nothing, and the current texture stays drawn; the next
frame publishes the same pixels again without reading the canvas back a second time. The guard's native lookup and field owner are part of
each transform's exact function proof.

Mission and World Map cache artwork in world coordinates, with a margin around
the visible rectangle. Small pans reuse it. Zoom moves it continuously through
the native camera and stretches the texture that is there. Nothing is painted
while the scale changes: a repaint holds the game for tens of milliseconds. When
the texture no longer covers the view, or is stretched to more than twice its
size, the map shows no artwork for the rest of the zoom. One sharp repaint
follows when the scale has held still for 150 ms, with raster detail in
eighth-octave steps. Textures are
bounded to 2048 pixels per edge. Hover and Shift inspection use independent
small textures, so moving the pointer does not rebuild terrain or remaining
markers. Closing a map withdraws its drawing. As on the Compass, a model that
is still in the render queue is retired, not freed: the next native callback
frees it once the queue lets go, and new uploads wait until then. A closed map
holds at most one such mesh and model. Graphics resets invalidate uploads, and
loader disposal frees
its detached canvases and listeners. Failed installation releases each resource
already acquired; one failed native withdrawal does not stop other cleanup.
The lifecycle reports a disposal failure once, clears ownership, and continues
renderer shutdown. Failure to load optional Maps code does not stop the game.
Missing native support hides that surface and skips its CPU painter. Compass
geometry remains available for a healthy Mission Map projection.

Exploration invalidation compares bitmap contents rather than the observation
sequence. Identical polls reuse the masks and artwork; real progress updates
at the existing model polling interval. Native presentation remains at the
game's frame rate. Cached textures trade bounded memory and slight raster
resampling during zoom for fewer CPU paints and GPU uploads.

Compass ranges also work without opening the Mission Map. Their radii are
1012, 1248, 2512, and 3500 Guild Wars units, projected from the certified
5000-unit Compass edge. Turning the Feature off keeps the player's choice of
rings and their opacities.

## Compass dock

One button beside the Compass opens one panel
([`compass-dock.ts`](../app/features/cartography/renderer/compass-dock.ts)). The
panel has a section for each map Feature that is on and can draw here, in this
order: Exploration grid (opacity, reveal range), Walking route (where the line
leads, Remove point, Follow quest, walkable terrain and its opacity), Compass ranges (colours, each ring
and its opacity), and in development builds Live evidence. With no section the
button does not show. The Elite Skill Planner draws on the Mission Map only, so
it has no section.

The dock owns placement, the drag, idle visibility, opening and closing, and
saving: one save runs at a time and the panel refuses input until it settles.
Sections ([`map-dock-sections.ts`](../app/features/cartography/renderer/map-dock-sections.ts))
only draw saved settings and ask the dock to save. They never turn a Feature on
or off; its switch stays in the Hub, the launcher and its shortcut. A slider
previews its opacity while it moves and saves once on release. The map style is
not in the dock: it is a look every map Feature shares, so it lives in
Settings › Appearance and the Hub.

The button sits centred beside the Compass, on the side with room for the panel.
The player can hide it (`compassButtonsShown`), set how visible it is while
closed (`cartographyControlIdleOpacity`), or drag it (`compassButtonsOffset`, a
pixel offset from its place beside the Compass). It keeps following the Compass
at that offset; the range rings stay on the Compass. A drag of a few pixels or
more is not a click, so it never opens the panel.

## Walking route

The route layer draws a line from the player to the point the player set, or to
the active quest while **Follow quest** is on. Solid is ground the player can
walk. Dotted is a direction only. It never leads to the ground nearest a place
it cannot reach.

**The player's point.** A short right-click on the Mission Map or World Map sets
it; a right-click on it removes it, as does **Remove point** in the Compass dock.
A press that is held or moves is a pan or camera turn and sets nothing. The
listeners are passive, so the game still receives every press. The point is kept
in continent map units, which every map of a continent shares, so it stays
through travel and loading. Another continent, arriving (within 250 units, along
the line and straight) or turning the layer off forgets it. It lives in the game
window only and is not saved. Walkable ground is thin on a zoomed-out map, so a
click within 14 screen pixels of ground means that ground.

**Where it leads** ([`route-lead.ts`](../app/features/cartography/renderer/route-lead.ts)).
The live walkable terrain answers for the area the player is in. For every other
area, [`route-areas.ts`](../app/features/cartography/renderer/route-areas.ts)
says which one a place clearly means and which exits lead there, through the
fewest areas. The line then ends at the first exit; the World Map adds the later
exits as dots on a dotted line. Without a known way, or where two areas share
the same ground, only the direction shows. An outpost holds ground of the area
outside its gate: when the search cannot reach the point there, the exit is taken
instead, and the point is tried again every 30 seconds, because a gate may have
opened. A running mission shares its map id with its outpost but not its exits, so
a point outside the mission gets a direction only. An area does not know what the
player has unlocked.

The table is generated from Guild Wars Today by
[`import-route-areas.ts`](../scripts/import-route-areas.ts), which pins the source
commit: `node --import ./scripts/ts-hook.mjs scripts/import-route-areas.ts
<checkout>`. It names one area per 4×4 map units, keeps the end of each exit that
lies on its own area's ground, and leaves out exits without a position or more
than 12 map units off that ground.

**Follow quest** (`cartographyFollowQuestEnabled`, off by default). The engine's
game part reads the quest marker from the `game.progress` building block while
this is on, and keeps it in `cartography-player-state.ts` with the map the
progress was read on. The client sets that marker in the game units of the map
the player is in, and points at the exit when the quest ends elsewhere, so the
marker is the search target as it is, and it counts only on that map. The
progress feed runs while this is on, even with Travel off. A client without a
reviewed quest lookup has no marker and draws no quest line. The player's own
point wins; the quest continues when it is gone. Turning Follow quest on removes
the point, and a right-click on the followed marker turns it off.

The player's position comes from the game snapshot, which runs when the verifier
proved target observation or the Xunlai action. Without both, no map layer that
needs the current area draws.

The reachability kernel searches the route (`cartography_reachability_route`)
over the same trapezoids, portals, blocked planes, and doorway rule as the
reachable-area flood. It is an A* search bounded by the trapezoid count and a
4,096-step answer. It writes into its own region, allocated on the first route,
so a route search never clears the cached reachable area. The answer holds
only geometry: each trapezoid's centre and the edge the line enters it by.
When the target is off the ground or no walkable way reaches it, the route
ends on the reached ground nearest the target and reports `reached = 0`. The
tracker still counts it as reached when that ground is within 250 units of the
player's point, or 1,200 of a quest marker or exit, which often stand in a
doorway; otherwise the rest of the way is dotted.

The renderer pulls the line tight through those edges (the funnel algorithm
described by Mikko Mononen) and trims it at the player each frame without new
kernel work. It searches again only when the target or instance changes, when
the player strays more than 500 units from the line, and every 30 seconds for
opened gates, never more than once a second and three seconds after a failed
search. The line is composed into the existing Compass, Mission Map, and World
Map textures; it adds no native slot. A surface redraws it only for a new line
or after the player has walked a set distance, because each redraw uploads that
surface's whole texture; a refresh that finds the same line redraws nothing.
The line is Okabe–Ito yellow on the Compass ranges' dark casing, so it stays
apart from the grid, terrain, and range colours.

The `gwCartographyRouteStats()` diagnostic reports the last search's status,
step count, expanded trapezoids, and milliseconds.

## Safety and lifecycle

Raw WASM addresses never reach the renderer. A generation mismatch, loading,
invalid scalar, excessive geometry, uncertain projection, or unsupported build
fails the dependent evidence layer closed. Travel withdraws stale orange and
terrain immediately without discarding a healthy continent snapshot.

An area without continent progress fails only that evidence layer closed with
the bounded `unsupported-area` reason. Certified local terrain can remain
available, but limited-area reachability cannot update visited-map knowledge.

Main stores visited-map knowledge atomically in
`cartography-map-knowledge.json`. The file contains global map geometry, not
account or character progress. Normal and Bird's Eye reveal modes stay
separate. Repeated visits only add proven cells. Corrupt data is quarantined,
and a different installed Guild Wars content generation or reachability kernel
starts an empty ledger.

## Evidence export

**Export Cartography Evidence** writes one strict report for the current
continent, an optional current-instance record, a deterministic color preview,
and `cartography-summary.txt`. The continent report remains exportable when the
kernel is unavailable. The summary labels amber as an estimate and includes the
exact current-instance failure reason.

Reports contain no account name, character name, route, chat, pointer, free
text, or raw memory.

## Verification

The operator matrix and capture labels are in
[Live cartography certification](live-cartography-certification.md). Shipping
requires stable projection through movement, rotation, pan, zoom, map-window
move and resize, travel, loading, close/reopen, and context restoration.
