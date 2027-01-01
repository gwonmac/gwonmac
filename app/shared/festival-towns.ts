/**
 * Owns which town each festival version of a town stands for. During a festival the game loads a
 * decorated copy of the town under a map id of its own (guild-wars-map-names.ts names them); it has
 * the same ground, exits and place in Travel as the town itself.
 */
const FESTIVAL_TOWNS: Readonly<Record<number, number>> = Object.freeze({
  808: 55, 809: 55, 810: 55, // Lion's Arch: Halloween, Wintersday, Canthan New Year
  811: 81, // Ascalon City: Wintersday
  812: 20, 813: 20, // Droknar's Forge: Halloween, Wintersday
  814: 82, // Tomb of the Primeval Kings: Halloween
  815: 242, 816: 242, // Shing Jea Monastery: Dragon Festival, Canthan New Year
  817: 194, // Kaineng Center: Canthan New Year
  818: 449, 819: 449, 820: 449, // Kamadan: Halloween, Wintersday, Canthan New Year
  821: 642, // Eye of the North: Wintersday
});

/** The map id a town has all year; every other map id is its own. */
export function yearRoundMapId(mapId: number): number {
  return FESTIVAL_TOWNS[mapId] ?? mapId;
}
