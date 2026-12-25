/**
 * Texas Hold'em, Blackjack and Baccarat, or null in a build without them
 * (EXPO_PUBLIC_CASINO=0). They bring a simulated-gambling rating and an
 * adults-only audience to the whole app, so a release for everyone must not
 * merely hide them: the condition is a constant when the bundle is made, and
 * the bundler drops the require with everything only it reaches. The build
 * scripts read the bundle back to be sure.
 */
export const CASINO = process.env.EXPO_PUBLIC_CASINO === '0' ? null : (require('./tables') as typeof import('./tables'));
