/**
 * Everything of the casino games' the rest of the app draws or asks. Only
 * ./index may import this file: that is what leaves the games out of a build.
 */
export { BACCARAT } from '@belot/games-baccarat';
export { BLACKJACK } from '@belot/games-blackjack';
export { HOLDEM } from '@belot/games-holdem';
export { BaccaratGame, BaccaratTable } from './BaccaratGame';
export { BlackjackGame, BlackjackTable } from './BlackjackGame';
export { CasinoScreen } from './CasinoScreen';
export { Card52View } from './Card52';
export { ChipDisc } from './Chips';
export { HoldemGame, HoldemTable } from './HoldemGame';

/** What the build scripts look for in a finished bundle: the games are in it, or they are not. */
export const MARK = 'casino-games-in-this-build';
