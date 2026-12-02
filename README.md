# Mineflayer End Chunk Trail Follower

A Minecraft bot for **6b6t** (Minecraft **1.21.11**) that flies around with an **elytra**, looks at every chunk the
server sends it, works out which chunks are **new** (nobody was ever there) and which are **old** (a player was there
before), and then **follows the trails of old chunks** that players leave behind. Trails usually lead to bases.

It was built for **the End**, but it also works in the Overworld and the Nether.

When it finds something interesting it tells you in the window, in a file, on a **live map in your web browser**, and
(if you want) in a **Discord channel**.

What it is made of:

| Part | Where it comes from |
| --- | --- |
| New/old chunk detection | A port of the **NewerNewChunks** module from [Trouser Streak](https://github.com/etianl/Trouser-Streak) (Meteor addon by etianl) |
| Elytra flight, connection handling, infinite elytra | Copied from **Mineflayer-Elytra-Mapper** (MIT licence, see `LICENSE.elytra-mapper`) |
| Auto `/login` | Copied from **Mineflayer-Elytra-Mapper** |
| Walking through 6b6t's two lobby portals | A port of the portal walker from [THM-Highway-Updater](https://github.com/Heenrick1/THM-Highway-Updater) |
| Trail following, base hints, live map | New in this project |

---

## Quick start (3 steps)

1. **Download:** on this page click the green **Code** button → **Download ZIP**. Open your Downloads folder, right
   click the ZIP → **Extract All...** (on a Mac just double click it).
2. **Get the bot ready in game:** log in to the bot account with your normal Minecraft, go to **the End**, wear an
   **elytra**, put **spare elytras** in the inventory, stand on open ground, log out. (New account? Type
   `/register yourpassword yourpassword` while you are in game.)
3. **Double-click the start file** in the extracted folder:
   - **Windows:** `start.bat`
   - **Mac:** `start.command` (if the Mac says it can't be opened: right click it → **Open** → **Open**)
   - **Linux:** run `./start.command` in a terminal

The start file does everything for you: it installs Node.js if it is missing (on Windows; on a Mac it opens the
download page if you don't have Homebrew), installs the bot's parts, asks for the bot's name and password the first
time, and starts the bot. Next time just double-click it again.

While it runs, open **http://localhost:3000** in your browser to watch the live map. To stop it, type `quit` and press
**Enter** in the bot's window (or just close the window).

Want to change the name or password later? Delete `config.json` and double-click the start file again, or open
`config.json` in Notepad.

The rest of this page explains every step in detail, in case something goes wrong or you want to do it by hand.

---

## Contents

1. [What you need](#1-what-you-need)
2. [Install Node.js](#2-install-nodejs)
3. [Download this bot and install it](#3-download-this-bot-and-install-it)
4. [Make your config file](#4-make-your-config-file)
5. [Get the bot account ready in game](#5-get-the-bot-account-ready-in-game)
6. [Start the bot](#6-start-the-bot)
7. [Watch it: the live map](#7-watch-it-the-live-map)
8. [Commands you can type while it runs](#8-commands-you-can-type-while-it-runs)
9. [Where the results are saved](#9-where-the-results-are-saved)
10. [How it works](#10-how-it-works)
11. [All the settings](#11-all-the-settings)
12. [Problems and fixes](#12-problems-and-fixes)
13. [Safety and rules](#13-safety-and-rules)

---

## 1. What you need

- A computer (Windows, Mac or Linux) that can stay on while the bot runs.
- **A Minecraft account for the bot.** Use one you can afford to lose. 6b6t lets you join with a cracked (offline) name,
  so a premium account is not required.
- **Elytras.** One on the bot's chest, and the more spares in its inventory the longer it can fly (it swaps them by itself).
  An elytra lasts about 7 minutes of flight, longer with Unbreaking.
- About 15 minutes for the first setup.

## 2. Install Node.js

> **Using the start file?** You can skip steps 2 to 4 and 6: `start.bat` / `start.command` do them for you.

Node.js is the program that runs the bot.

1. Go to **https://nodejs.org**.
2. Download the version marked **LTS** (the big green button). Any version 18 or newer works.
3. Run the installer and click **Next** through every step (the default settings are fine).
4. Check that it worked:
   - **Windows:** press the **Windows key**, type `cmd`, press **Enter**. A black window opens (this is the "terminal").
   - **Mac:** press **Cmd + Space**, type `terminal`, press **Enter**.
   - In that window type the line below and press **Enter**:
     ```
     node -v
     ```
   - You should see something like `v22.11.0`. If it says "not recognized" or "command not found", restart the computer
     and try again.

## 3. Download this bot and install it

**Option A, easiest (no git needed):**

1. On this repository's GitHub page, click the green **Code** button, then **Download ZIP**.
2. Find the ZIP in your Downloads folder, right click it, choose **Extract All...** (Windows) or double click it (Mac).
3. Move the extracted folder somewhere easy, for example your Desktop. It is called
   `Mineflayer-end-chunk-trail-follower-main`.

**Option B, with git:**
```
git clone https://github.com/Heenrick1/Mineflayer-end-chunk-trail-follower.git
```

**Now open a terminal inside the bot's folder:**

- **Windows:** open the folder in File Explorer, click the address bar at the top (where the folder path is), type `cmd`
  and press **Enter**. A terminal opens already inside the folder.
- **Mac:** open Terminal, type `cd ` (with a space after it), drag the folder into the Terminal window, press **Enter**.

**Install the bot's parts** (only needed once). In that terminal type:
```
npm install
```
Wait until it finishes (it can take a minute). Warnings in yellow are normal. If you see red `ERR!` lines, see
[Problems and fixes](#12-problems-and-fixes).

## 4. Make your config file

The config file tells the bot which account to use and how to behave.

**Easiest:** in the terminal type `npm run setup` and answer the questions (name, password, optional Discord webhook).
It writes `config.json` for you. Or do it by hand:

1. In the bot's folder, find **`config.example.json`**.
2. Make a copy of it and name the copy **`config.json`** (exactly that name).
   - Windows: right click → **Copy**, right click → **Paste**, then right click the copy → **Rename**.
     If Windows hides file endings, the copy may show as `config.example - Copy`; rename it to `config` and check that its
     type still says JSON file. (To see file endings: File Explorer → **View** → tick **File name extensions**.)
   - Or in the terminal: `copy config.example.json config.json` (Windows) / `cp config.example.json config.json` (Mac/Linux).
3. Open `config.json` with Notepad (Windows: right click → **Open with** → **Notepad**) or TextEdit (Mac).
4. Change **`YourBotName`** to your bot account's Minecraft name. Keep the quotes around it.
5. **Password:** put the account's 6b6t password between the quotes after `"password":`. The bot types `/login <password>`
   by itself, once, right after it joins.
   - The bot does **not** register accounts. If the account is brand new, register it yourself first (step 5 below
     shows how), then put that password here. If the password is empty the bot will not start and tells you why.
   - With a **premium (Microsoft) account**, set `"auth": "microsoft"`. The first time it runs, the window shows a link
     and a code: open the link, type the code, and sign in. No password goes in the file.
6. Save the file.

Your `config.json` should now look roughly like this:

```json
{
  "account": {
    "username": "MyBotAccount",
    "auth": "offline",
    "password": "the-password-you-registered-with"
  },
  "server": { "host": "mc.6b6t.org", "version": "1.21.11" },
  ...
}
```

> **Keep `config.json` private.** It holds the bot's password. It is listed in `.gitignore`, so git will never upload it.
> If you prefer, leave the password out of the file and set it as an environment variable called `MC_PASSWORD` instead.

## 5. Get the bot account ready in game

The bot starts flying from **wherever the account logged out**. So before the first run:

1. Log in to the bot account with your normal Minecraft (version 1.21.11). If the account is new, the server asks you to
   register: type `/register <password> <password>` (the same password twice). Use that password in `config.json`.
2. Go to **the End** (or wherever you want to hunt).
3. Put an **elytra on the chest slot**, and put **spare elytras** in the inventory.
4. Stand on **open ground with nothing above you**, for example the top of an End island, away from the main island.
   The bot jumps, opens its elytra and boosts upwards from there.
5. Log out.

Tips:
- Bases are rarely near spawn, so the bot ignores old chunks within 15000 blocks of 0,0 (that area is old in every direction). So it first flies out past 15000 blocks before it starts looking for trails. Change `trail.ignoreSpawnRadius` to use a different distance.
- Start near the outer End islands. If you already know roughly where trails are, start the bot near them.

## 6. Start the bot

In the terminal inside the bot's folder:
```
npm start
```

What you will see, step by step:
1. `🚀 Connecting as ...` - it joins 6b6t.
2. `In the spawn lobby ...`, `🌀 lobby portal 1/2 ...`, `🌀 through lobby portal 1/2`, then the same for portal 2 - 6b6t
   puts you in two lobbies one after the other; the bot walks into each portal by itself.
3. `🔑 sent /login.` - the auto login.
4. `✅ On main server.`
5. `🪽 launching: jump take-off ...` then `🪽 gliding at Y..., boost on.` - it is flying.
6. While flying: `🧭 trail spotted near ...`, `🧭 back on the trail ...`, `🏁 trail ENDED at ...`, `🏠 POSSIBLE BASE at ...`.

To stop the bot: type `quit` and press **Enter**, or press **Ctrl + C**.

Leave the window open while it runs. If the computer goes to sleep the bot disconnects, so turn sleep off while hunting.

## 7. Watch it: the live map

While the bot runs, open your web browser and go to **http://localhost:3000**

- **Red** squares: new chunks (nobody was here).
- **Green** squares: old chunks (the trail).
- **Yellow**: old chunks not visited since an old version. **Orange**: generated in an old version.
- The **white dot** is the bot, the line shows where it is heading, the **blue dot** is where it is aiming.
- White boxes mark chunks where a possible base was found (see section 9b).
- The top bar shows position, what it is doing, speed and elytra durability.

## 8. Commands you can type while it runs

Type these into the bot's window and press **Enter**:

| Command | What it does |
| --- | --- |
| `status` | Prints everything: position, mode, elytra durability, chunks seen |
| `pause` | Stops flying (it will glide down, so only use this over land!) |
| `resume` | Carries on |
| `heading 90` | Changes the direction it scans in when there is no trail. 0 = east (+X), 90 = south (+Z), 180 = west (-X), 270 = north (-Z) |
| `say hello` | Sends a chat message as the bot |
| `quit` | Disconnects and closes |

## 9. Where the results are saved

Everything goes into the **`data`** folder, one folder per server and dimension:

```
data/mc.6b6t.org/
  base-chunks.json        every chunk where a base was found (see below)
  findings.log            one readable line per base found
  resume-state.json       where the bot was and which trail it followed (see 9c)
  base-chunk-data/        the actual data of each base chunk, one small file each (e.g. overworld_-5_12.json.gz)
  events.jsonl            every trail found / gap / end / base, one per line, with the time
  the_end/
    NewChunkData.txt      chunk coordinates [x, z] of every new chunk
    OldChunkData.txt      ... old chunks
    BeingUpdatedChunkData.txt
    OldGenerationChunkData.txt
```

The chunk files use the same names and `[x, z]` format as Trouser Streak's saved chunk data, and they are loaded again
when the bot restarts, so it remembers what it already saw. Multiply a chunk coordinate by 16 to get block coordinates.

The full log of each run is in **`bot.log`**.

**Discord (optional):** make a webhook in your Discord server (Server Settings → Integrations → Webhooks → New Webhook →
Copy Webhook URL) and paste it into `config.json` under `bases.discordWebhook`. Trail ends and possible bases are posted
there. Keep that URL private too.

### 9b. The base finder (and where the base chunks are saved)

As well as following trails, the bot checks **every chunk it loads** for signs that a player built there. This is a port
of the block checks of the **BaseFinder** module in Trouser Streak. A chunk is flagged when it has any of these:

| Finder | What it flags | Setting (in `baseFinder`) |
| --- | --- | --- |
| `portal` | Nether portal blocks (an open portal) | `portals`, `portalMin` (default 1 block) |
| `bubble` | Bubble columns (water elevators); natural ones exist under oceans, so the default is 3 or more | `bubbleColumns`, `bubbleMin` (3) |
| `sky` | Player blocks higher than the Overworld naturally goes (snow, stone, ice and similar are ignored) | `skyBuild`, `skyY` (260), `skyMin` (3 blocks) |
| `bedrock` | Bedrock where the world cannot make it: Overworld above the floor, Nether between floor and roof | `bedrock`, `bedrockOffset` (4), `bedrockMin` (1) |
| `spawner` | A mob spawner in a chunk with none of the blocks that go with natural ones (mossy cobblestone, cobweb, stone brick stairs, nether brick fence, chain...) | `spawners` |
| `netherRoof` | Anything built on top of the Nether roof (Y 128 and up, mushrooms ignored) | `netherRoof`, `roofMin` (3) |
| `list1` ... `list7` | Unusual blocks players use (lists copied from the original: coloured concrete, copper, shulker boxes, beacons, command blocks, crafting tables, beds, hoppers...). A chunk is flagged when it has at least `min` blocks from a list | `lists` |
| storage | Lots of storage: chests, shulkers, beacons, beds... adding up to `bases.minScore` (8) | `bases.minScore` |

The finder is **off-able and tunable** in `config.json`. For example:

```json
"baseFinder": {
  "skyMin": 10,
  "bubbleColumns": false,
  "lists": {
    "3": { "min": 6 },
    "6": { "enabled": false },
    "7": { "enabled": true, "min": 2, "blocks": ["glowstone", "sea_lantern"] }
  }
}
```

`"enabled": false` at the top of `baseFinder` turns the whole thing off. List 7 is your own list. Each list has `enabled`,
`min` (how many blocks make a hit) and `blocks` (replace the default list). Block names are the normal Minecraft ones
(`chiseled_bookshelf`, no `minecraft:` needed). Names that do not exist in 1.21.11 are ignored.

**Where the base chunks are saved.** Every flagged chunk is written to **`base-chunks.json`** (next to the other data, in
`data/<server>/`), with its dimension, chunk x/z, block coordinates, why it was flagged, the time it was first found,
the last time it was seen and how often. A chunk is only ever listed once, **also across restarts**: the file is loaded
again when the bot starts, and a base that is already in it is not announced again. Each new find also adds one line to
**`findings.log`**. You can change both locations in `config.json`:

```json
"bases": { "savedChunksFile": "C:/Users/you/Desktop/bases.json", "findingsLog": "C:/Users/you/Desktop/findings.txt" }
```

(leave them `""` for the default).

**The chunk data itself.** For every flagged chunk the bot also saves the chunk's real block data, in `base-chunk-data/`
(one `.json.gz` file per chunk, named `<dimension>_<chunkX>_<chunkZ>.json.gz`). Only flagged chunks are saved, never every
loaded chunk, and the data is kept exactly as the server sent it and gzipped, so a file is typically a few KB to a few
tens of KB. Inside (after un-gzipping) is JSON with the dimension, chunk x/z, lowest Y, why it was flagged, where the block
entities (chests etc.) are, and the chunk data as base64. To read one back in code:
`require('./lib/chunk-save').readSavedChunk('data/mc.6b6t.org/base-chunk-data/overworld_-5_12.json.gz')` gives
`{ meta, sections }`. A file that already exists is not overwritten. Turn it off with `"saveChunkData": false` under `bases`,
or move the folder with `"chunkDataDir"`. A base chunk number times 16 gives its block coordinates, and the `x`/`z`/`y` in the file
are the first suspicious block, so you can fly straight there.

What is **not** ported: the original also looks at *entities* (item frames, villagers, boats, name tags, animal clusters,
gateways). The bot only reads chunk data, so those finders are left out.

### 9c. Picking the trail up again after a kick or restart

While it flies, the bot saves a small file, **`resume-state.json`** (in `data/<server>/`, every 5 seconds): where it is, which
way it is heading, which dimension, and what it knows about the trail it is following (recent aim points, the path it
already flew). If the connection drops, you get kicked, you end up back in the lobby or on a backup server, or you stop and
start the bot again, then **after it is back on the main server** (after the lobby portals and the login) it reads that file:

- If the file is **fresh** (younger than `resume.maxAgeMinutes`, default **30 minutes**) and from **the same dimension**,
  the bot flies back toward the spot where it left the trail, aiming a little along its old heading. Once it is within
  `resume.arriveRadius` blocks (default 150) of that spot it hands over to the trail logic with the old state, so it carries
  on in the same direction and does not turn back onto ground it already covered. The status shows mode `returning` while it
  flies back, and the log says `↩️ resuming` and `↩️ back on the old trail`.
- If the file is **too old** or from **another dimension** it is ignored and the bot starts fresh (the log says why).
- While it is flying back, the file is not overwritten, so a second kick on the way still resumes the same trail.

```json
"resume": { "enabled": true, "maxAgeMinutes": 30, "arriveRadius": 150, "saveEverySec": 5, "file": "" }
```

Set `"enabled": false` to always start fresh. Delete `resume-state.json` if you want to forget the old trail.

## 10. How it works

**New and old chunks (from Trouser Streak's NewerNewChunks).** Every chunk the server sends contains, for each 16×16×16
section, a "palette": the list of block types used in it. When the server *generates* a chunk, it builds those lists
in a fixed order while it places blocks. When it *loads a chunk from disk* (because someone was there before), the
lists come out in a different order. In the End there is an even clearer sign: a freshly generated chunk still has a
leftover `plains` biome at the start of its biome list, a loaded one does not. The bot reads the chunk data itself, in
the exact order the server wrote it, and applies the same rules as the original module (including its detectors for
chunks generated in old versions). The optional liquid and block-update tricks are there too (`detection` settings).

**Following trails.** When a player flies somewhere, every chunk around them gets loaded and saved. So their path shows
up as a band of old (green) chunks through new (red) ones. The bot:
1. **Scans:** flies straight (away from spawn) until it sees a **dense** cluster of old chunks (10 or more) on two
   decisions in a row. A few scattered old chunks are ignored.
2. **Approaches** it, picking the end of the cluster that points away from spawn (bases are far out).
3. **Follows:** keeps aiming at the farthest old chunk ahead that is *connected* to the band under it, so it follows
   curves and ignores random single old chunks. The heading is smoothed: it is blended with the direction the last
   ~20 aim points moved in, so it flies a steady line instead of lurching. While there is still trail ahead, chunks
   more than 90° off its heading are ignored, so it does not jump onto a trail that crosses the one it is on. But when
   nothing is ahead any more and a real band (6+ chunks, at least 80 blocks long) carries on to the side or even
   backwards, that is a **sharp turn** (90°, 135°, a hairpin...) and it turns and follows it. Chunks it flew past are
   remembered (it keeps about 64 blocks of the ground around its path as "passed", and ignores trail within 96 blocks of
   where it flew earlier), so it never turns back onto the trail it came along. At a fork it takes the longer branch, or the left/right one if you set `forkBias`.
4. **Gaps:** if the trail seems to stop, it flies straight for 5 seconds (trails often have holes), then **circles for
   12 seconds** to look around and find it again, then flies on straight for up to 400 blocks.
5. **End:** if the trail does not come back, it reports **"trail ENDED"** at that spot (often a base), turns 90° and
   scans for the next trail.

**Base hints.** Each chunk also lists its "block entities" (chests, shulker boxes, beds, signs, beacons...). A chunk
with a lot of them is reported as a **possible base**. An area with old chunks in every direction is reported as a
**possible base area**. Note that End cities have a couple of chests too, so check the reports yourself.

**Flying (from Mineflayer-Elytra-Mapper).** The bot jumps, opens the elytra at the top of the jump, and uses the same
firework-boost physics a real client uses (no rockets are used in the default `"client"` boost mode). It holds a safe
cruise height (Y 280-330 in the End, well above anything anyone can build), steers by looking where it wants to go, dives
to recover if it stalls, and puts on a fresh elytra from its inventory before the worn one breaks.

## 11. All the settings

Everything is optional except `account.username`. Settings you leave out use the defaults below.

**account**
| Setting | Default | Meaning |
| --- | --- | --- |
| `username` | | The bot's Minecraft name |
| `auth` | `"offline"` | `"offline"` (cracked) or `"microsoft"` (premium) |
| `password` | `""` | The account's password, sent with `/login` (needed for offline accounts) |

**server**
| Setting | Default | Meaning |
| --- | --- | --- |
| `host` | `"mc.6b6t.org"` | Server address |
| `port` | `25565` | Server port |
| `version` | `"1.21.11"` | Minecraft version |
| `directConnect` | `false` | `true` for a normal server without 6b6t's lobby portals |
| `portals` | see below | How the bot walks through the spawn lobby portals |

**server.portals** (from THM-Highway-Updater)
| Setting | Default | Meaning |
| --- | --- | --- |
| `count` | `2` | How many lobby portals to walk through (6b6t has 2) |
| `startDelaySec` / `betweenDelaySec` | `8` / `6` | Wait before the first portal / between portals |
| `searchRadius` | `48` | How far it looks for a portal |
| `timeoutSec` / `retries` | `30` / `2` | Give up on a portal that does nothing after this long, this many times |
| `positions` | `[]` | Optional exact portal spots from F3, e.g. `[[12, 64, -30], [5, 70, 18]]`. Empty = nearest portal |
| `viewDistance` | `"far"` | How many chunks to ask for (the server decides the real number) |

**login** (the auto login from Mineflayer-Elytra-Mapper)
| Setting | Default | Meaning |
| --- | --- | --- |
| `autoLogin` | `true` | Type `/login <password>` once after joining (it never registers) |
| `loginCommand` | `"/login %s"` | `%s` is replaced by the password |
| `delayMs` | `1000` | Wait this long after joining before typing it |

**flight**
| Setting | Default | Meaning |
| --- | --- | --- |
| `takeoff` | `"jump"` | `"jump"` (from flat ground) or `"walkoff"` (walk off an edge with 30+ blocks of drop, like the mapper) |
| `boost` | `"client"` | `"client"` (no rockets used) or `"rockets"` (really uses firework rockets from the inventory) |
| `cruiseSpeed` | `20` | Blocks per second. Slower = follows tight curves better |
| `cruise` | End `[280, 330]`, Overworld `[360, 450]`, Nether `[140, 200]` | Height band per dimension, e.g. `{ "the_end": [260, 300] }` |
| `infiniteElytra` | `false` | The mapper's trick that stops the elytra wearing out. Servers can patch it; it turns itself off if it stops working |
| `swapAtDurability` | `12` | Put on a fresh elytra when this little is left |
| `lowElytraCommand` | `""` | Sent once when the LAST elytra is nearly broken, e.g. `"/home base"` |
| `maxLaunchFailures` | `5` | Stop after this many failed take-offs in a row |

**trail**
| Setting | Default | Meaning |
| --- | --- | --- |
| `scanHeadingDeg` | `null` | Direction to scan in when there is no trail (0 = east, 90 = south, 180 = west, 270 = north). `null` = straight away from spawn |
| `prefer` | `"away"` | Which way to follow a newly found trail: `"away"` from spawn, `"toward"` spawn, or `"forward"` (least turning) |
| `ignoreSpawnRadius` | `15000` | Old chunks closer than this to 0,0 are ignored |
| `trailTypes` | `["old", "beingUpdated", "oldGeneration"]` | Which chunk types count as trail |
| `scanRadius` | `160` | How far around it looks (blocks) |
| `gapBlocks` | `400` | How far it flies on (after circling) before it calls the trail ended |
| `scanTurnDeg` | `90` | How much it turns after a trail ends |
| `lockMinChunks` | `10` | A cluster needs this many old chunks before it locks on (lower = follows thinner or shorter trails, higher = ignores more noise). `minTrailChunks` is the old name and still works |
| `lockConfirmSteps` | `2` | The cluster must be seen on this many decisions (about 1 second each) in a row |
| `coneDeg` / `maxBendDeg` | `60` / `90` | Trail chunks within `coneDeg` of the heading are preferred; up to `maxBendDeg` it still follows a bend. Chunks further off are only used for a sharp turn (see `turnMinChunks`), never while there is trail ahead |
| `turnMinChunks` / `turnMinDistance` | `6` / `80` | A sharp turn is accepted when nothing is ahead and an off-heading band of at least this many chunks reaches at least this many blocks away |
| `passRadius` / `backRadius` | `64` / `96` | Trail within `passRadius` blocks of where it flies counts as passed. Off-heading trail within `backRadius` of where it flew earlier is the trail it came along, not a turn |
| `smoothPoints` / `smoothWeight` | `20` / `0.5` | Heading smoothing: how many recent aim points to average, and how much of that direction to use (`0` = aim straight at the chunk) |
| `refindAfterSec` | `5` | After the trail stops, fly straight this long, then start circling |
| `circleSec` / `circleDegPerStep` | `12` / `30` | How long it circles to find the trail again (`0` = never circle) and how sharply |
| `forkBias` / `forkBiasWeight` | `"none"` / `0.35` | At a fork take the `"left"` or `"right"` branch (as seen on the map from above, north up). `"none"` = the longer branch |

**detection** (Trouser Streak settings)
| Setting | Default | Meaning |
| --- | --- | --- |
| `paletteExploit` | `true` | The main new chunk detection |
| `beingUpdatedDetector` | `true` | Detect chunks not visited since <=1.17 |
| `overworldOldChunksDetector` / `netherOldChunksDetector` / `endOldChunksDetector` | `true` | Detect chunks generated in old versions |
| `liquidExploit` | `false` | Also use flowing water/lava |
| `blockUpdateExploit` | `false` | Also use block updates (may be wrong) |

**bases**
| Setting | Default | Meaning |
| --- | --- | --- |
| `minScore` | `8` | How many player blocks a chunk needs to count as a possible base (shulker 3, beacon 5, bed 2, ender chest 2, chest 1, sign 1...) |
| `discordWebhook` | `""` | Discord webhook URL (or set the `DISCORD_WEBHOOK` environment variable) |
| `savedChunksFile` | `""` | Where the found base chunks are saved (`""` = `data/<server>/base-chunks.json`) |
| `findingsLog` | `""` | One text line per base found (`""` = `data/<server>/findings.log`) |
| `saveChunkData` | `true` | Also save the real data of each flagged chunk |
| `chunkDataDir` | `""` | Folder for those files (`""` = `data/<server>/base-chunk-data`) |

**baseFinder** (see section 9b for what each finder does)
| Setting | Default | Meaning |
| --- | --- | --- |
| `enabled` | `true` | The whole finder |
| `portals` / `portalMin` | `true` / `1` | Open nether portals |
| `bubbleColumns` / `bubbleMin` | `true` / `3` | Bubble columns |
| `skyBuild` / `skyY` / `skyMin` | `true` / `260` / `3` | Player blocks above this height (Overworld) |
| `bedrock` / `bedrockOffset` / `bedrockMin` | `true` / `4` / `1` | Unnatural bedrock |
| `spawners` | `true` | Spawners without a natural structure around them |
| `netherRoof` / `roofMin` | `true` / `3` | Builds on the Nether roof |
| `lists` | lists 1 to 6 on | Per list `enabled`, `min`, `blocks`; list 7 is yours |

**resume** (see section 9c)
| Setting | Default | Meaning |
| --- | --- | --- |
| `enabled` | `true` | Resume the trail after a kick, restart or lobby trip |
| `maxAgeMinutes` | `30` | A saved state older than this is ignored |
| `arriveRadius` | `150` | Distance to the saved spot at which it hands over to the trail logic |
| `saveEverySec` | `5` | How often the state file is saved while flying |
| `file` | `""` | Other location for the file (`""` = `data/<server>/resume-state.json`) |

**web**
| Setting | Default | Meaning |
| --- | --- | --- |
| `enabled` | `true` | The live map |
| `port` | `3000` | http://localhost:3000 |
| `host` | `"127.0.0.1"` | Only your own computer can open it. `"0.0.0.0"` lets other devices on your network see it |

**connection** (from the mapper): `reconnectBaseSec`, `reconnectMaxSec`, `rateLimitCooldownSec`, `captchaCooldownMin`.

Other: `dataDir` (`"./data"`), `logFile` (`"./bot.log"`), `logLevel` (`"info"`, or `"debug"` for much more detail).

## 12. Problems and fixes

| What you see | What to do |
| --- | --- |
| `'node' is not recognized` / `command not found: node` | Node.js is not installed or the computer needs a restart (step 2) |
| `npm ERR!` during `npm install` | Check your internet, then run `npm install` again. Make sure the terminal is inside the bot's folder (you should see `package.json` there) |
| `No config file at ...config.json` | You skipped step 4, or the file is named `config.json.txt`. Turn on file name extensions and rename it |
| `config.json is not valid JSON` | A comma or quote is missing. Paste the file into https://jsonlint.com to find the line |
| The server says the password is wrong, or asks you to /register | Put the account's real password in `account.password`. A new account must be registered first with your normal Minecraft (step 5) |
| `account.password is empty` | Put the account's password in `config.json` |
| `Kicked (captcha)` / anti-bot message | Log in to the bot account once with your normal Minecraft and complete the check. The bot never tries to solve it |
| Stuck in a lobby (`no nether portal within 48 blocks`) | Stand in the lobby with your normal Minecraft, press F3, note the portal's x y z and put it in `server.portals.positions` |
| `Kicked (rate-limit)` / "logging in too fast" | It waits and retries by itself |
| `take-off failed ... landed before the elytra opened` | Move the bot to flat open ground with nothing overhead, or use `"takeoff": "walkoff"` from a high edge |
| `no elytra to wear` | Put an elytra on the bot (or in its inventory) |
| `last elytra is almost broken` | It is out of spares. Add more elytras next time, or set `lowElytraCommand` |
| `live map could not start on port 3000` | Something else uses that port. Set `"web": { "port": 3001 }` |
| It locks on to junk / follows tiny trails | Raise `trail.lockMinChunks` (for example 16). If it ignores real trails, lower it (for example 6) |
| It loses a trail on sharp corners | Lower `trail.turnMinChunks` (for example 4) and `trail.turnMinDistance`, or raise `trail.circleSec`. If it jumps onto crossing trails, raise `trail.turnMinChunks` or lower `trail.maxBendDeg` |
| It follows a trail the wrong way | Set `trail.prefer` to `"toward"` or `"forward"`, or use the `heading` command and restart it near the trail |
| It never finds a trail | It may be in an untouched area. Use `heading` to send it somewhere else, or start it nearer to known activity |

Run the self-tests (no server needed) with `npm test`.

## 13. Safety and rules

- **The End has no floor.** If the last elytra breaks over the void the bot dies and drops everything. Carry plenty of
  spares, or set `lowElytraCommand`.
- 6b6t allows 3 accounts per IP address; do not run more bots than that.
- Follow the server's rules. The bot only reads what the server sends; it never breaks or places blocks and never
  attacks anyone.
- It never tries to get around anti-bot checks: if the server asks for a human check, a human has to do it.

## Credits and licence

- New chunk detection: logic ported from **NewerNewChunks** in [Trouser Streak](https://github.com/etianl/Trouser-Streak) by etianl.
- Elytra flight, connection manager, infinite elytra and launch check: **Mineflayer-Elytra-Mapper**, MIT licence
  (`LICENSE.elytra-mapper`).
- Auto login: Mineflayer-Elytra-Mapper. Lobby portal walker: [THM-Highway-Updater](https://github.com/Heenrick1/THM-Highway-Updater) (public domain).
- Base finder: block checks ported from **BaseFinder** in Trouser Streak (etianl). The Trouser Streak repository has **no
  licence file**, only a README credits section, so this is credited here rather than relicensed: if etianl objects, the
  module (`lib/basefinder.js`) can simply be removed.
- This project: MIT licence (`LICENSE`).
