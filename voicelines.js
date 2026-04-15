// =============================================================================
// voicelines.js — Dwarven voice line playback system
// =============================================================================
//
// Drop .mp3 / .wav / .ogg files into the category sub-folders:
//
//   voicelines/join/      — played when the bot first joins a voice channel
//   voicelines/between/   — played between songs (with a random chance)
//   voicelines/leave/     — played when the bot leaves or the queue empties
//
// Files are scanned at runtime, so you can add or remove voice lines without
// touching any code.
// =============================================================================

import { readdirSync, existsSync, createReadStream } from "fs";
import { join, dirname, extname } from "path";
import { fileURLToPath } from "url";
import {
  createAudioPlayer,
  createAudioResource,
  AudioPlayerStatus,
  NoSubscriberBehavior,
} from "discord-voip";

const __dirname = dirname(fileURLToPath(import.meta.url));
const VOICELINES_DIR = join(__dirname, "voicelines");

const SUPPORTED_EXTENSIONS = new Set([".mp3", ".wav", ".ogg", ".webm"]);

// -----------------------------------------------------------------------------
// getRandomVoiceLine(category)
// Scans the folder for the given category and returns a random file path,
// or null if the folder is empty / missing.
// -----------------------------------------------------------------------------
export function getRandomVoiceLine(category) {
  const dir = join(VOICELINES_DIR, category);
  console.log(`[VoiceLine] Looking for "${category}" files in: ${dir}`);
  console.log(`[VoiceLine] Directory exists: ${existsSync(dir)}`);
  if (!existsSync(dir)) return null;

  const files = readdirSync(dir).filter((f) =>
    SUPPORTED_EXTENSIONS.has(extname(f).toLowerCase())
  );
  console.log(`[VoiceLine] Found ${files.length} audio file(s):`, files);
  if (!files.length) return null;

  const picked = join(dir, files[Math.floor(Math.random() * files.length)]);
  console.log(`[VoiceLine] Picked: ${picked}`);
  return picked;
}

// -----------------------------------------------------------------------------
// playVoiceLine(queue, category)
//
// Plays a random voice line from the given category in the guild's current
// voice connection.
//
// How it works:
//   1. Gets the voice connection and music AudioPlayer from the queue's
//      dispatcher (discord-player uses "discord-voip" internally, so we
//      can't look up connections via the @discordjs/voice global map).
//   2. Creates a temporary AudioPlayer, subscribes it to the connection,
//      and plays the voice line file through it.
//   3. When the voice line ends (or errors), restores the original player.
//
// Returns a Promise<boolean> — true if a voice line was played, false if
// skipped (no files, no connection, etc.).
// -----------------------------------------------------------------------------
export function playVoiceLine(queue, category) {
  return new Promise((resolve) => {
    const filePath = getRandomVoiceLine(category);
    if (!filePath) {
      console.log(`[VoiceLine] No file found for "${category}" — skipping`);
      return resolve(false);
    }

    const connection = queue?.dispatcher?.voiceConnection;
    if (!connection) {
      console.log(`[VoiceLine] No voice connection on queue dispatcher — skipping`);
      return resolve(false);
    }

    console.log(`[VoiceLine] Playing "${category}" voice line through connection`);

    const musicPlayer = queue.dispatcher.audioPlayer;

    const vlPlayer = createAudioPlayer({
      behaviors: { noSubscriber: NoSubscriberBehavior.Play },
    });

    const resource = createAudioResource(createReadStream(filePath));

    connection.subscribe(vlPlayer);
    vlPlayer.play(resource);

    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;

      vlPlayer.stop(true);

      // Brief pause so the voice line doesn't slam straight into the music
      setTimeout(() => {
        if (musicPlayer) {
          try {
            connection.subscribe(musicPlayer);
          } catch {
            // Connection may have been destroyed while the voice line played
          }
        }

        resolve(true);
      }, 1000);
    };

    vlPlayer.on(AudioPlayerStatus.Idle, finish);
    vlPlayer.on("error", (err) => {
      console.error("Voice line playback error:", err.message);
      finish();
    });

    // Safety net — never block longer than 15 seconds
    setTimeout(finish, 15_000);
  });
}
