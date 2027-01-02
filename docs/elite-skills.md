# Elite skills

Elite skills joins the installed skill catalogue to a pinned GWToolbox++
capture-location list. The imported list owns boss names, map IDs, alternate
positions, capture regions, and encounter notes. It never authorizes travel.
See [third-party notices](../THIRD-PARTY-NOTICES.md#elite-capture-locations).

## Data and tracking

Foo's reviewed captures (Guild Wars Today) improve that list: where the bosses
stand, the easiest way to 300 of the 302 skills, the outpost it starts from, and
the length of the walk. Toolbox still decides which boss has which skill.

Rebuild the list with `python3 scripts/import-elite-locations.py <Toolbox checkout>`,
then `node --import ./scripts/ts-hook.mjs scripts/import-elite-captures.ts <foogw.github.io checkout>`.
The second step keeps every location id, because saved lists hold them. It
leaves underground maps alone: his coordinates there are not world-map units.
The importer accepts only the reviewed location and enum source hashes. Review the geographic
section boundaries before accepting another revision. Location coordinates
are world-map units. Empty coordinates mean no usable boss position; they
must never become a marker at zero or an invented entrance.

Main stores `elite-tracking.json` beside each account profile's build library.
The existing privacy-safe character key separates characters. Named actions
are validated and serialized before an atomic save. Concurrent actions merge
against current disk state. Tracking records the skills on My list, at most one
chosen boss for each of them, and each character's planner preferences: the
class selection, the learned choice, the open tab, and whether the planner was
open. Search is never saved. Released files with one active boss, older
preferences or the retired `missionMap` switch load normally and are rewritten
on their next save ([migrations](migrations.md)).
An absent preferences object uses defaults without discarding an existing plan.
Tracking does not record learned skills, routes,
character names, or account unlocks. Corrupt documents are quarantined.

A skill is learned only when the current character's live observation says so.
An absent observation or an ID outside its observed range means unknown.
Account unlocks never imply that the current character learned a skill.
The party observation that carries it is dropped when the character or map
changes and then read again at once: the kernel publishes only changes, so
waiting for the next one could leave learned skills unknown for the session.

## Settings

The planner is its own Feature, the **Elite Skill Planner**
(`app/features/elite-skills/`), drawn by the map engine in
`app/features/cartography/`. In the game, the Hub's **Elite Skill Planner** row
opens its Feature page.

- Its switch (`eliteSkillsEnabled`, on by default) adds the planner and its
  markers. Turning it off removes both without affecting the other map
  Features.
- **Mission Map markers** (`eliteMissionMapMarkers`, on by default) shows the
  bosses of the current area that still have a skill for this character.

## The way to a skill

`app/shared/elite-planner.ts` decides where to capture a skill. Foo's reviewed
captures come first: the walk is measured from his outpost and shown in minutes
at normal speed, without the fights. When the character has not unlocked that
outpost, or the boss has no reviewed capture, the planner uses the straight line
from the nearest unlocked outpost on the continent, shows no time, and names the
easier start. The effort that orders bosses is the walk plus a charge when the boss's note says that it needs a quest, a
mission or a dungeon level, or is not always there. A boss in the current area
comes first. A boss whose skill cannot be captured comes last. The easiest boss
is the suggestion until the player picks another.

Outposts come from the game's own area table and the character's unlocked maps
(`unlockedOutposts` in `app/shared/game-progress.ts`). Without that observation
the planner names no outpost and offers no trip. A mission starts in its own
outpost. **Travel** uses Travel's `toOutpost` link, so Travel keeps its own
checks and its question before leaving an explorable area.

## Planner

Open the native World Map. **Elite skills** in its upper-right corner opens the
planner, which has two tabs.

**Find skills** lists the skills of the chosen classes by continent, area and
walk. The class button follows the observed professions until the player picks
classes. **Not learned** (default), **Learned** and **All** use this character's
learned skills; without that observation every skill is shown, and the planner
says why. Search ignores both choices, accents and apostrophes, and matches
skill, attribute, boss and area.

**My list** holds the skills this character wants, as numbered stops: the
current area, then the current continent, then the shortest walk. A learned
skill is hidden from the list but stays in the file, so a wrong read never costs
the player their list. The notice that a skill was learned appears only when the
learned skills of the same loaded character kept everything and gained one to
three skills, one of them on the list. Loading, a character switch and a late
read of the previous character therefore never announce one.

A skill opens over the list with its description, its boss, what to know first,
the trip, and its other bosses. Choosing another boss for a listed skill saves
that choice. The Build Library's **Find capture locations** opens the same view,
with or without the World Map. Esc goes back one step at a time: class list,
skill, shared marker, search, then the planner.
Descriptions, mechanics, and skill artwork come from the installed client.
The shared detail component follows the game's own skill description: the
skill type ("Elite Axe Attack"), costs in the game's order, quarter seconds as
fractions, and attribute-scaled values highlighted. With an observed attribute
rank, the value for that rank replaces the `10...45` range, which stays in the
tooltip. Aftercast appears only when it differs from the usual ¾ second. Cost
and timing icons are locally bundled Tango-style artwork with accessible labels.
See [icon attribution](../THIRD-PARTY-NOTICES.md#guild-wars-wiki-stat-icons).

Opening the World Map restores the saved open choice; closing a native map
never overwrites it. No panel opens by itself without a World Map.

## Map markers

The World Map shows one marker for each skill of the open tab, at its suggested
boss. While My list is empty, it shows the skills of Find skills. An opened
skill shows all its bosses and every spawn position. The Mission Map shows the
unlearned skills of the current area that are on My list or belong to the
character's classes, whatever the planner filters say, with a short list of them
beside the map.

Markers are skill icons without the client's built-in four-pixel rim. A gold
frame marks My list; a heavier one marks the target, which is the opened boss or
the first stop. Learned skills dim and carry a ✓. Markers grow with the game's
own map zoom, up to 1.8 times. Markers that would cover each other become one
with the number of its skills; the target keeps its place. Groups form in map
units at the stepped zoom, so a pan never changes them and the drawn marker and
its click target always hold the same bosses. A boss with several possible
positions shows "1/4", "2/4", … on the Mission Map, and on the World Map while
it is hovered or the target. Dotted links join those positions. A boss that walks
a loop has one marker, and dots show the loop while it is hovered or the target.

Markers draw inside the native map draw event, after Cartography. Game panels,
tooltips, map fades, and map clipping cover them exactly like the map's own
icons. Each distinct marker look is painted once into an atlas at the game's
framebuffer resolution. Each marker and each link dot is one native world
rectangle that samples the atlas, so markers stay sharp at every zoom. A pan
changes nothing. A zoom step moves the rectangles and sends the unchanged atlas
again from a cached copy. Only a changed look paints the atlas again. A target
outside the map view moves to the map edge with an arrow toward its position.

Guild Wars keeps receiving every pointer move. The host asks the game which
frame is under the pointer. A marker responds only when that frame is its map or
one of the map's children, so a panel over a marker keeps the pointer. Hovering
shows a short tooltip. A click opens the skill, or the list of skills that share
the marker. Only a left press on a marker is taken from the game; right-drag
panning and all other presses reach the map. Map markers are pointer targets
only; the planner lists are the keyboard path to the same details.

Both maps require matching certified frame generations, a valid world
anchor, and a current area that belongs to the campaign world map. Unsupported
areas, transitions, and stale observations withdraw the affected markers.
Known positions are spawn references, never observations of a living boss.
Empty coordinates remain a notes-only capture target.

Turning the Elite Skill Planner off removes the planner and its markers
and stops their frame reads. Changing the character clears learned status and
loads that character's saved plan. Failed saves retain unsaved edits visibly and
offer **Retry** or **Restore saved setup**.
Ordered saves preserve rapid typing and finish for their original character after
a character switch; old responses never replace the new character’s setup.
Wiki buttons resolve reviewed
boss or skill entries through a closed, validated main-process action.

## Verification

`tests/unit/elite-skills.test.ts` covers data provenance and persistence.
`tests/unit/elite-map-projection.test.ts` covers native projection refusal and
wiki input validation. `tests/unit/elite-map-graphics.test.ts` covers world-anchored
native textures, reuse during pan, and edge withdrawal.
`tests/client-artifact/native-map-graphics.test.ts` executes the Elite surfaces,
their draw order after Cartography, and the bounded map pointer answer against
the real client. Tools component tests cover searching, tracking, character
changes, learned status, captures, trips, Mission Map markers, marker activation,
pointer claiming, failure recovery, and marker placement.
`tests/unit/elite-planner.test.ts` covers the suggested boss and the order of stops.
`tests/unit/companion-observer-pollers.test.ts` guards the reread after a map change.

Run `pnpm --filter @gwonmac/tools-ui dev`, then open `/?elites` for an offline interaction fixture.
It uses six illustrative skill records and synthetic map frames. A plain canvas
uses the same marker painter and pointer rules. Add `&fullCatalogue` to exercise
a full-length list with synthetic skill names. It does not prove native
alignment, panel coverage, game input, or capture behavior. Live game QA must
check a known boss on both maps, a game panel dragged over a marker, native
pan/zoom, an area transition, character switching, the learned choice after
entering a map, a trip to the named outpost, a capture, a numbered marker,
Mission Map markers off/on, and Elite Skill Planner off/on. Keep the standard live cartography checks
as the owner of native projection certification.
