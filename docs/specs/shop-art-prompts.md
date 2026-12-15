# Shop art prompts (Nano Banana)

Art for the next shop items. Brews and most dice skins are drawn in code and need none; the
[picture dice](#picture-dice) at the end come from a sheet of flat squares.

## How to make one

1. Attach three of the game's stickers as style references: `cheering_ghost.webp`,
   `heart_ghost.webp` and `sunglasses_ghost.webp` (in `apps/web/src/art/stickers/`).
2. Paste the style block, then the prompt for the picture.
3. Save the result as the file name in the heading, for example `cackle.png`, into `art-inbox/` at
   the top of the project. Do not edit it: `node import-art.mjs` (in `e2e/`) cuts out the flat
   background, trims it and resizes it.

A flat background is asked for on purpose. Image models tend to paint a fake checkerboard when asked
for a transparent background. The import tool copes with the flat pink the model actually painted
for the first batch, and with magenta; it needs the white die-cut border to stay unbroken.

## Style block (paste first, every time)

```text
Make one die-cut sticker in exactly the same style as the attached ghost stickers: a chubby, rounded kawaii character, thick deep indigo outline with rounded joins, a thick clean white die-cut border around the whole shape, soft two-tone shading with a lavender shadow side, big glossy dark eyes or happy closed arcs, small rose-pink blush cheeks. Palette: warm white, lavender, violet and plum, with small touches of golden yellow and dusty pink. Cozy, witchy and playful. Not candy colored, no rainbow, no neon, no heavy glitter. One centered subject filling about 90 percent of a square 1:1 canvas, nothing cut off. Background: one solid flat pure magenta (#FF00FF), no gradient, no shadow, no checkerboard. Use no magenta anywhere in the sticker itself. No text and no lettering.
```

## Cauldron Crew (already in the game as placeholders)

### cackle

```text
A little black-plum cauldron character with stubby feet, grinning wide in a gleeful cackle with squeezed happy eyes, bright green potion bubbling over the rim and three round bubbles popping above it.
```

### mischief

```text
A plump black cat (deep plum-black) sitting upright, half-lidded golden eyes, a sly little smile, whiskers, dusty pink inner ears, tail curled around its paws, looking like a plan is about to work.
```

### ribbit

```text
A round moss-green toad with big eyes on top of its head, a wide flat unbothered smile, a few darker spots, wearing a tiny purple witch hat tipped to one side.
```

## Moonlit Charms (already in the game as placeholders)

### foresaw

```text
A crystal ball on a small plum stand, glowing violet with swirling mist and one calm, smug, half-lidded eye inside it, two tiny golden stars beside it.
```

### moonMood

```text
A golden crescent moon with a sleepy content face, closed eyes and rosy cheeks, wearing a soft lavender nightcap, one little star beside it.
```

### broom

```text
A witch's broomstick with a tiny excited ghost riding it, flying up and to the right, straw bristles trailing a short ribbon of lavender sparkles, a small plum bow on the handle.
```

## Table Talk (new pack: things you want to say during a game)

### soClose

```text
The round white ghost holding two fingers a tiny distance apart, wincing with one eye shut, one small blue sweat drop, a single white die tipped on its edge beside it.
```

### yourTurn

```text
The round white ghost tapping a tiny wristwatch, one eyebrow raised in a patient but pointed look, holding a small golden hourglass in its other hand.
```

### gasp

```text
The round white ghost gasping in shock, both hands on its cheeks, eyes wide and round, mouth an open O, wearing a small string of pearls, three little golden surprise marks above its head.
```

## Winter Haunt (new pack)

### cocoa

```text
The round white ghost wrapped in a chunky plum knit scarf, cradling a steaming mug of cocoa with both hands, eyes closed and content.
```

### tangled

```text
The round white ghost happily tangled in a string of warm golden fairy lights, looking down at the knot with a sheepish smile.
```

### snowCat

```text
A black cat curled in a ball asleep inside an upturned witch hat, a small mound of snow on the hat's brim and a few snowflakes around it.
```

## Cat Parade (new celebration for a Yatzy)

Save as `catParade.png`. Use the style block but change "square 1:1" to "wide 21:9", and
"One centered subject" to "One row of subjects".

```text
A single row of five little cats marching from left to right, all facing right, evenly spaced, paws on one shared baseline at the bottom: a black cat beating a tiny drum, a grey cat in a small witch hat, a cream cat waving a lavender flag, a ginger cat with a dusty pink bow, and a black cat carrying a paper lantern. Each looks delighted.
```

## Picture dice

A picture dice skin wears one square picture on all six faces; the game draws the raised pips and
the shine on top. One prompt makes a sheet of nine to choose from. Do not attach the stickers (the
model copies their white border), and there is no theme to keep to.

```text
Create a sample sheet of 9 completely different surface designs, arranged in a 3 by 3 grid of equal squares with plain white gaps between them. Be bold and surprising: choose your own themes, materials, art styles and colors, and make all nine unlike each other. Anything goes: stone, fabric, paintings, nature, space, food, retro patterns, or something I wouldn't think of.

Each square is a flat swatch seen perfectly straight on, filled edge to edge, that will be wrapped around a small object in a game. So in every square: no objects in perspective, no shadows, no shine or glare, no frame, no text or numbers, and no dots or small round spots. Use large simple shapes that still read when the square is only 100 pixels wide. Make each square either mostly light or mostly dark, not a mix of both, and keep its middle calm. Make the image as high resolution as you can.
```

For another batch, reply `9 more, all completely different from the ones so far.`

To add a skin from a sheet:

1. Save the sheet as `art-inbox/dice-sheet-<n>.png` (or `.webp`).
2. In `e2e/import-art.mjs`, give the skin its sheet and square (1 to 9, left to right, top to bottom),
   then run `node import-art.mjs <id>` in `e2e/`.
3. Add the skin to `packages/shared/src/catalog.ts` and `cosmetics/skins/skins.ts`, choosing a pip
   color that stands out from the picture.
4. Render its shop picture: `node shop-pictures.mjs <lab build> <id>`.
