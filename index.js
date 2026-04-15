// =============================================================================
// index.js — Discord Music Bot entry point
// =============================================================================
//
// HOW NODE.JS MODULES WORK
// ------------------------
// Node.js uses a module system to split code into reusable pieces.
// `require()` (CommonJS) or `import` (ESM) loads other modules.
// Here we use ESM-style imports — to enable this, your package.json
// needs:  "type": "module"
//
// The packages below are installed via npm (npm install ...).
// They live in your node_modules/ folder and are listed in package.json
// under "dependencies".
// =============================================================================

import { Client, GatewayIntentBits, Events } from "discord.js";
import { Player } from "discord-player";
import { DefaultExtractors } from "@discord-player/extractor";
import { YoutubeExtractor } from "discord-player-youtubei";
import { playVoiceLine } from "./voicelines.js";

// -----------------------------------------------------------------------------
// ENVIRONMENT VARIABLES
// -----------------------------------------------------------------------------
// Storing secrets (like your bot token) directly in code is a bad practice —
// if you ever push to GitHub, they get exposed.
//
// The standard pattern is to use a .env file:
//   BOT_TOKEN=your_token_here
//
// `process.env` is a built-in Node.js object that contains all environment
// variables. The `dotenv` package loads your .env file into process.env
// automatically when your app starts.
//
// Install it with:  npm install dotenv
// Then add this import at the very top of any file that needs env variables.
import "dotenv/config";

const BOT_TOKEN = process.env.BOT_TOKEN;

// Guard clause — fail early with a clear message if the token is missing,
// rather than getting a confusing error deep in the Discord library.
if (!BOT_TOKEN) {
  console.error("ERROR: BOT_TOKEN is not set. Create a .env file with BOT_TOKEN=your_token");
  process.exit(1); // Exit with code 1 = something went wrong (0 = clean exit)
}

// -----------------------------------------------------------------------------
// DISCORD CLIENT
// -----------------------------------------------------------------------------
// The Client is your bot's connection to Discord.
//
// "Intents" tell Discord which events your bot wants to receive.
// Discord won't send you events you haven't declared — this reduces
// unnecessary traffic. You only need what you actually use.
//
// Guilds        = basic server info (always needed)
// GuildMessages = receiving messages in servers
// GuildVoiceStates = knowing when users join/leave voice channels (needed for music)
// MessageContent = reading the actual text of messages (requires enabling in
//                  the Developer Portal under "Privileged Gateway Intents")
// -----------------------------------------------------------------------------
const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.GuildVoiceStates,
    GatewayIntentBits.MessageContent,
  ],
});

// -----------------------------------------------------------------------------
// DISCORD PLAYER
// -----------------------------------------------------------------------------
// discord-player wraps @discordjs/voice and yt-dlp to handle:
//   - Searching YouTube/Spotify
//   - Managing a per-server queue
//   - Connecting to and playing in voice channels
//
// We pass the client so the player can hook into Discord's voice system.
//
// skipFFmpeg: false  — ensures FFmpeg is used to transcode audio to Opus,
//                      which is the format Discord requires. If FFmpeg is
//                      missing or disabled, tracks appear to finish instantly
//                      because there is no audio pipeline to send.
// useLegacyFFmpeg: false — use the modern FFmpeg API
// -----------------------------------------------------------------------------
const player = new Player(client, {
  skipFFmpeg: false,
  useLegacyFFmpeg: false,
});

// -----------------------------------------------------------------------------
// EXTRACTOR SETUP
// -----------------------------------------------------------------------------
// Extractors are plugins that know how to fetch audio from specific sources.
//
// We load two layers:
//   1. DefaultExtractors — handles Spotify, SoundCloud, Vimeo, Apple Music,
//      and attachments. Spotify links get resolved to YouTube automatically.
//   2. YoutubeiExtractor — handles YouTube URLs and search queries. Built on
//      youtubei.js (pure Node.js), so no Python or yt-dlp binary is needed.
//
// Order matters: YoutubeiExtractor is registered last so it takes priority
// for YouTube URLs over any fallback in DefaultExtractors.
// -----------------------------------------------------------------------------
await player.extractors.loadMulti(DefaultExtractors, {
  bridgeProvider: "auto",
});
await player.extractors.register(YoutubeExtractor, {});

// -----------------------------------------------------------------------------
// VOICE LINE CONFIGURATION
// -----------------------------------------------------------------------------
// Tracks which guilds have heard a "join" voice line this session, so we only
// play it once per connection (first track = join, subsequent = between).
//
// BETWEEN_SONG_VOICE_LINE_CHANCE controls how often a voice line plays between
// songs. 0.5 = 50% of the time. Set to 1 for every song, 0 to disable.
// -----------------------------------------------------------------------------
const guildSessions = new Set();
const BETWEEN_SONG_VOICE_LINE_CHANCE = 0.5;

// -----------------------------------------------------------------------------
// BOT EVENTS
// -----------------------------------------------------------------------------
// Discord communicates with your bot through events (the Observer pattern).
// client.on(eventName, callback) registers a listener that runs every time
// that event fires. client.once() is the same but only fires one time.
//
// Events.ClientReady fires when the bot has logged in and is ready to operate.
// -----------------------------------------------------------------------------
client.once(Events.ClientReady, (readyClient) => {
  // readyClient is the logged-in client — we use it to safely access .user
  console.log(`✅ Logged in as ${readyClient.user.tag}`);
  console.log(`   Serving ${readyClient.guilds.cache.size} server(s)`);
});

// -----------------------------------------------------------------------------
// MESSAGE HANDLER — Prefix-based commands (!play, !skip, etc.)
// -----------------------------------------------------------------------------
// Events.MessageCreate fires every time a message is sent in any channel
// your bot can see. We read the content and route to the right command.
//
// NOTE: Slash commands (/play) are the modern Discord standard and require
// registering commands via the REST API. Prefix commands (!play) are simpler
// to start with, which is why we use them here for learning.
// -----------------------------------------------------------------------------
client.on(Events.MessageCreate, async (message) => {
  // Ignore messages from other bots (including ourselves) to prevent loops
  if (message.author.bot) return;

  const PREFIX = "!";

  // Check if the message starts with our prefix
  if (!message.content.startsWith(PREFIX)) return;

  // Parse the command and arguments
  // Example: "!play Never Gonna Give You Up"
  //   -> args    = ["play", "Never", "Gonna", "Give", "You", "Up"]
  //   -> command = "play"
  //   -> args    = ["Never", "Gonna", "Give", "You", "Up"]
  const args = message.content.slice(PREFIX.length).trim().split(/\s+/);
  const command = args.shift().toLowerCase(); // .shift() removes and returns the first element

  // Route to command handlers
  // We use a switch instead of many if/else blocks — easier to read and extend
  switch (command) {
    case "play":
      await handlePlay(message, args);
      break;
    case "skip":
      await handleSkip(message);
      break;
    case "stop":
      await handleStop(message);
      break;
    case "queue":
      await handleQueue(message);
      break;
    case "pause":
      await handlePause(message);
      break;
    case "resume":
      await handleResume(message);
      break;
    case "help":
      await handleHelp(message);
      break;
    default:
      // Unknown command — silently ignore or send a hint
      message.reply(`Unknown command. Type \`!help\` for a list of commands.`);
  }
});

// -----------------------------------------------------------------------------
// COMMAND: !play <query or URL>
// -----------------------------------------------------------------------------
async function handlePlay(message, args) {
  // Make sure the user actually provided something to play
  if (!args.length) {
    return message.reply("Please provide a song name or URL. Example: `!play Bohemian Rhapsody`");
  }

  // Make sure the user is in a voice channel — we can't join if we don't know where
  const voiceChannel = message.member?.voice?.channel;
  if (!voiceChannel) {
    return message.reply("You need to be in a voice channel first!");
  }

  const query = args.join(" "); // Rejoin the args into a single search string

  try {
    // player.play() finds the track, joins the voice channel, and starts
    // playback (or queues the track if something is already playing).
    // Each Discord server (guild) gets its own independent queue.
    //
    // nodeOptions configures the behaviour of this server's queue node:
    //   metadata        — attach anything you want; we store the text channel
    //                     so player events can send messages back to it
    //   leaveOnEmpty    — leave the voice channel if everyone else leaves
    //   leaveOnEnd      — leave after the queue finishes
    //   The Cooldown values add a delay before leaving, so a quick !play
    //   after a song ends doesn't require the bot to rejoin.
    //   selfDeaf        — bot deafens itself (good practice, saves bandwidth)
    const { track } = await player.play(voiceChannel, query, {
      nodeOptions: {
        metadata: { channel: message.channel },
        leaveOnEmpty: true,
        leaveOnEmptyCooldown: 5000,
        leaveOnEnd: true,
        leaveOnEndCooldown: 5000,
        selfDeaf: true,
      },
      requestedBy: message.author,
    });

    message.reply(`⛏️ Loaded into the Mine Shaft: **${track.title}** by ${track.author}`);
  } catch (error) {
    console.error("Play error:", error);
    message.reply(`Something went wrong: ${error.message}`);
  }
}

// -----------------------------------------------------------------------------
// COMMAND: !skip
// -----------------------------------------------------------------------------
async function handleSkip(message) {
  // getQueue() returns the queue for this server, or null if there isn't one
  const queue = player.nodes.get(message.guild.id);

  if (!queue || !queue.isPlaying()) {
    return message.reply("Nothing is playing right now.");
  }

  queue.node.skip();
  message.reply("⏭️ Blasted past that one!");
}

// -----------------------------------------------------------------------------
// COMMAND: !stop
// -----------------------------------------------------------------------------
async function handleStop(message) {
  const queue = player.nodes.get(message.guild.id);

  if (!queue) {
    return message.reply("Nothing is playing right now.");
  }

  guildSessions.delete(message.guild.id);
  queue.node.pause();
  message.reply(`⏹️ Stopped and cleared the Mine Shaft.`);

  // Play a farewell voice line before disconnecting
  await playVoiceLine(queue, "leave");

  // Queue may have been cleaned up while the voice line played
  const currentQueue = player.nodes.get(message.guild.id);
  if (currentQueue) currentQueue.delete();
}

// -----------------------------------------------------------------------------
// COMMAND: !queue
// -----------------------------------------------------------------------------
async function handleQueue(message) {
  const queue = player.nodes.get(message.guild.id);

  if (!queue || !queue.tracks.size) {
    return message.reply("⛏️ The Mine Shaft is empty. Use `!play` to load it up!");
  }

  // Build a readable list of upcoming tracks
  // .toArray() converts the queue's collection to a plain array
  // .slice(0, 10) limits to the first 10 so the message doesn't get too long
  const upcoming = queue.tracks
    .toArray()
    .slice(0, 10)
    .map((track, i) => `${i + 1}. **${track.title}** — ${track.author}`)
    .join("\n"); // .join() combines the array into a single string with newlines

  const current = queue.currentTrack;
  const total = queue.tracks.size;

  message.reply(
    `⛏️ **The Mine Shaft** — ${total} track${total === 1 ? "" : "s"} in the queue\n\n` +
    `🔩 **Now forging:** ${current?.title ?? "Nothing"}\n\n` +
    `**Up next:**\n${upcoming}`
  );
}

// -----------------------------------------------------------------------------
// COMMAND: !pause
// -----------------------------------------------------------------------------
async function handlePause(message) {
  const queue = player.nodes.get(message.guild.id);

  if (!queue || !queue.isPlaying()) {
    return message.reply("Nothing is playing right now.");
  }

  queue.node.pause();
  message.reply("⏸️ The miners put down their pickaxes.");
}

// -----------------------------------------------------------------------------
// COMMAND: !resume
// -----------------------------------------------------------------------------
async function handleResume(message) {
  const queue = player.nodes.get(message.guild.id);

  if (!queue) {
    return message.reply("Nothing is in the queue.");
  }

  queue.node.resume();
  message.reply("⚒️ Back to the forge!");
}

// -----------------------------------------------------------------------------
// COMMAND: !help
// -----------------------------------------------------------------------------
async function handleHelp(message) {
  const helpText = `
⛏️ **DwarfFM — Rock, Stone and Metal from the depths**

\`!play <song or URL>\` — Load a track into the Mine Shaft
\`!skip\`               — Blast past the current track
\`!stop\`               — Shut down the forge and clear the Mine Shaft
\`!queue\`              — Inspect the Mine Shaft
\`!pause\`              — Hold the pickaxe
\`!resume\`             — Back to work!
\`!help\`               — Show this message
  `.trim();

  message.reply(helpText);
}

// -----------------------------------------------------------------------------
// PLAYER EVENTS — Feedback from discord-player
// -----------------------------------------------------------------------------
// The player emits its own events. This is how you react to things like
// a track starting, the queue ending, or an error during playback.
// -----------------------------------------------------------------------------

// Fires when a track begins playing.
// We pause playback, play a Dwarven voice line, then resume before the
// music starts — giving the bot its signature personality.
player.events.on("playerStart", async (queue, track) => {
  const guildId = queue.guild.id;

  // First track of a session → play a "join" voice line.
  // Subsequent tracks → play a "between" voice line (random chance).
  const isFirstTrack = !guildSessions.has(guildId);
  let category = null;

  if (isFirstTrack) {
    guildSessions.add(guildId);
    category = "join";
  } else if (Math.random() < BETWEEN_SONG_VOICE_LINE_CHANCE) {
    category = "between";
  }

  console.log(`[playerStart] Guild: ${guildId} | First track: ${isFirstTrack} | Category: ${category}`);

  if (category) {
    queue.node.pause();
    const played = await playVoiceLine(queue, category);
    console.log(`[playerStart] Voice line played: ${played}`);

    // Guard: queue may have been stopped while the voice line played
    const currentQueue = player.nodes.get(guildId);
    if (currentQueue) currentQueue.node.resume();
  }

  queue.metadata.channel.send(
    `⚒️ Now forging: **${track.title}** by ${track.author}`
  );
});

// Fires when the queue runs out of tracks.
// The bot is still connected (leaveOnEndCooldown keeps it around), so we
// have time to play a farewell voice line before it auto-disconnects.
player.events.on("emptyQueue", async (queue) => {
  guildSessions.delete(queue.guild.id);
  queue.metadata.channel.send(
    "🪨 The Mine Shaft is empty. The forge has gone cold. Load it up with `!play`!"
  );
  await playVoiceLine(queue, "leave");
});

// Fires when the audio player itself hits an error mid-stream
player.events.on("playerError", (queue, error) => {
  console.error("Player error:", error);
  queue.metadata.channel.send(`💥 The forge exploded: ${error.message}`);
});

// Fires on general queue/extractor errors
player.events.on("error", (queue, error) => {
  console.error("General error:", error);
});

// Fires when the bot disconnects from a voice channel (kicked, moved, etc.)
player.events.on("disconnect", (queue) => {
  guildSessions.delete(queue.guild.id);
});

// -----------------------------------------------------------------------------
// LOGIN
// -----------------------------------------------------------------------------
// This is the last line — it starts the connection to Discord.
// Everything above just *defines* behaviour; this line kicks it all off.
//
// client.login() returns a Promise. We don't await it here because Node.js
// keeps running as long as there are active connections — the bot stays
// online until you kill the process (Ctrl+C).
// -----------------------------------------------------------------------------
client.login(BOT_TOKEN);