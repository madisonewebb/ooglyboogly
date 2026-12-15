# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

One family's adults, playing together on evening Discord voice calls, from laptops, desktops and
phones held either way. Nobody is a stranger; the table is at most eight people who know each other well. The job
is a relaxed game night: roll, decide which box to fill, watch everyone else's turns, and see who
wins.

## Product Purpose

Rollhouse is a private five-dice scoring game (the Yatzy family of rules) that runs as a Discord
Activity. Each player can fill 1 to 5 scorecards at once. Success is the family choosing it for game
night and staying in it between turns because watching is pleasant, not only playing.

## Positioning

It is made for one family, not a market. The server rolls every die with a secure random source and
every screen plays the same recorded physical tumble, so the dice feel real and nobody can doubt
them.

## Operating Context

- Launched inside Discord's Activity frame during a voice call; sign-in is Discord's own.
- On a phone the Activity may be turned either way, and upright the notch and Discord's own buttons
  cover the top of the screen.
- One table per Activity instance. Play styles: Take turns (seat order or shuffled once) and
  Everyone at once (also used for games spread over days).
- Between turns, players watch the active player's dice tray and switch between players' score pads
  with tabs.
- Evening use is the primary scene. Light and dark modes both exist; the system setting is the
  default.

## Capabilities and Constraints

- React + Vite client, React Three Fiber dice scene with physics tumbles recorded offline and
  replayed; Colyseus server is authoritative and clients send only intents.
- Every color comes from one palette file with a WCAG AA (4.5:1) contrast test on every text pairing.
- Text sizes Regular / Large / Extra large scale the whole UI (rem-based); minimum body size is 17px.
- Reduced motion, fast rolls, and a volume control are user preferences stored on the device.
- The whole score pad must fit a laptop window without scrolling.
- On a phone held either way, Roll and Write it in must stay on screen wherever the player has
  scrolled, the dice must be big enough to tap, and the pad must never scroll sideways, at up to five
  cards and any text size.
- When a game ends, the table can go straight back to the lobby for another: nobody relaunches.
- Up to 8 seats; each seat has a unique player color, chosen in the lobby and shown on avatars, the
  pad's numbers and the dice cup.

## Brand Commitments

- Name: Oogly Boogly, what the owner's grandma says when someone is one die from a Yatzy
  (`BRAND_NAME` in `packages/shared/src/brand.ts`; the `rollhouse` slug stays in code and infra).
- The previous candy-shop identity is rejected entirely: no candy names, colors, motifs or
  vocabulary. The owner wants only a light touch of femininity in its place.
- The "Sunprint" cyanotype look that followed was rejected too, once she saw it running: no
  script typefaces, no paper or print textures, nothing old-fashioned.
- The chosen look is "Lavender evening", picked from rendered mockups of the real screens:
  modern and clean, dark plum with lavender and a pink accent (plus a lavender daytime theme),
  rounded headings. New looks are judged on rendered screens, never on descriptions alone.

## Evidence on Hand

No photography, illustrations, logos or marketing assets exist beyond the code-drawn dice scene and
icons. There are no testimonials, metrics or public claims, and none should be invented.

## Product Principles

- The dice are the show: rolls must stay fair, physical and the same on every screen.
- Watching is part of playing: what's on screen between your turns should be worth looking at.
- Calm over flashy: an evening game among family, never a casino or a slot machine.
- Scores stay a surprise: no running totals during a game, on purpose. Totals appear with the
  results.
- Readable at a glance on a laptop or a phone, at any text size.

## Accessibility & Inclusion

WCAG AA contrast for all text, rem sizing with three text sizes, keyboard play (Space to roll),
visible focus, and reduced-motion support are existing commitments to preserve.
