# Shop art prompts (Nano Banana)

Art for the next shop items. Dice skins and brews are drawn in code and need none.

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
