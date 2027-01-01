The Walking route draws a yellow line from you to a point you set, on the Compass, Mission Map and World Map, so you can walk to a place without checking the map at every turn. It can also lead you to your active quest.

### Use it
1. Right-click the Mission Map or World Map to set a point.
2. Follow the line on the Compass. The point goes away when you arrive.
3. To remove it earlier, right-click the point again, or click **Remove point** in the panel of the Compass button.

A solid line is ground you can walk on. A dotted line shows a direction only: the way there is not known, or nothing walkable leads there. The line updates when you leave it or a gate opens.

The point stays when you travel to another area of the same continent. When it lies in another area, the line leads to the exit to take, and the World Map shows the rest of the way through the next areas as a dotted line. The point is removed when you reach another continent or close the game.

### Follow your quest
Turn on **Follow quest** in the panel of the Compass button. The line then leads to your active quest, the same place the game’s quest marker shows. When the quest is in another area, it leads to the exit the game marks. A point of your own comes first; your quest continues when you arrive or remove the point. To stop following, click **Follow quest** again or right-click the quest’s marker on the map.

### Details
- **Turn on:** :setting[Walking route]{to="features/tool:walking-route"}, needs :setting[Use Features]{to="features/gwonmacTools"}. It is on by default; nothing shows until you set a point or follow a quest.
- **Open:** you can assign a shortcut to **Walking route** and **Walkable terrain** on its Feature page; both start unassigned. In the [Hub]($docs.hub), the **Walking route** row opens these settings.
- **Settings:** :setting[Follow quest]{to="features/cartographyFollowQuestEnabled"} leads to your active quest and stays on until you turn it off. :setting[Walkable terrain]{to="features/cartographyOverlayEnabled"} shades the areas you cannot walk on, on the Compass and Mission Map. :setting[Walkable terrain opacity]{to="features/cartographyWalkabilityOpacity"} sets how strongly it shows.
- **Limits:** supported PvE maps only. Some exits are not known, and a few areas share the same ground on the map; the line then shows the direction only. The route does not know which areas and outposts you have unlocked.
- **Thanks:** the exits and area outlines come from Guild Wars Today (foogw.github.io) by Foo.
