import "dotenv/config";
import { google } from "googleapis";
import { readFileSync, existsSync } from "fs";
import { resolve, dirname } from "path";
import { fileURLToPath } from "url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const TOKEN_PATH = resolve(__dirname, "..", ".youtube-token.json");

const TIMEZONE = process.env.TIMEZONE || "Africa/Lagos";

// Service schedule (Lagos time)
const SERVICES = [
  {
    name: "Sunday School",
    time: "08:50",
    envVar: "YOUTUBE_PLAYLIST_SUNDAY_SCHOOL",
  },
  {
    name: "Devotional Service",
    time: "10:40",
    envVar: "YOUTUBE_PLAYLIST_DEVOTIONAL",
  },
  {
    name: "Revival Service",
    time: "17:00",
    envVar: "YOUTUBE_PLAYLIST_REVIVAL",
  },
];

// YouTube video category IDs
const CATEGORY_MUSIC = "10";

function getOAuth2Client() {
  const clientId = process.env.YOUTUBE_CLIENT_ID;
  const clientSecret = process.env.YOUTUBE_CLIENT_SECRET;
  const redirectUri =
    process.env.YOUTUBE_REDIRECT_URI || "http://localhost:3000/oauth2callback";

  if (!clientId || !clientSecret) {
    throw new Error(
      "Missing YOUTUBE_CLIENT_ID or YOUTUBE_CLIENT_SECRET in environment",
    );
  }

  const oauth2Client = new google.auth.OAuth2(clientId, clientSecret, redirectUri);

  if (process.env.YOUTUBE_REFRESH_TOKEN) {
    oauth2Client.setCredentials({
      refresh_token: process.env.YOUTUBE_REFRESH_TOKEN,
    });
  } else if (existsSync(TOKEN_PATH)) {
    const tokens = JSON.parse(readFileSync(TOKEN_PATH, "utf-8"));
    if (tokens.refresh_token) {
      oauth2Client.setCredentials(tokens);
    } else {
      throw new Error(
        "No refresh_token found in .youtube-token.json. Re-run youtube-auth.js",
      );
    }
  } else {
    throw new Error(
      "No YOUTUBE_REFRESH_TOKEN in env and no .youtube-token.json found. Run youtube-auth.js first.",
    );
  }

  return oauth2Client;
}

function getNextSunday() {
  const now = new Date();
  const dayOfWeek = now.getDay();
  const daysUntilSunday = dayOfWeek === 0 ? 7 : 7 - dayOfWeek;
  const sunday = new Date(now);
  sunday.setDate(now.getDate() + daysUntilSunday);
  return sunday;
}

function formatDateTitle(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}${month}${day}`;
}

function buildScheduledTime(sundayDate, timeStr) {
  const [hours, minutes] = timeStr.split(":").map(Number);
  const scheduled = new Date(sundayDate);
  scheduled.setHours(hours, minutes, 0, 0);
  return scheduled.toISOString();
}

async function listExistingBroadcasts(youtube, sundayDate) {
  const dateTitle = formatDateTitle(sundayDate);
  const titlePrefix = dateTitle;
  const existing = [];

  try {
    const resp = await youtube.liveBroadcasts.list({
      part: ["id", "snippet", "status"],
      mine: true,
      maxResults: 50,
    });

    for (const broadcast of resp.data.items || []) {
      if (broadcast.snippet.title.includes(titlePrefix)) {
        existing.push({
          id: broadcast.id,
          title: broadcast.snippet.title,
          status: broadcast.status.lifeCycleStatus,
          url: `https://www.youtube.com/watch?v=${broadcast.id}`,
        });
      }
    }
  } catch (e) {
    console.log(`  Skipping duplicate check: ${e.message}`);
  }

  return existing;
}

async function findOrCreateStream(youtube) {
  const knownStreamId = process.env.YOUTUBE_STREAM_ID;
  if (knownStreamId) {
    console.log(`  Using configured stream ID: ${knownStreamId}`);
    try {
      const resp = await youtube.liveStreams.list({
        part: ["id", "snippet", "cdn", "status"],
        id: [knownStreamId],
      });
      if (resp.data.items && resp.data.items.length > 0) {
        const stream = resp.data.items[0];
        console.log(
          `  Stream found: ${stream.snippet.title} (${stream.cdn.ingestionInfo?.streamName || "no key"})`,
        );
        return knownStreamId;
      }
    } catch (e) {
      console.log(`  Configured stream ID not found: ${e.message}`);
    }
  }

  const knownKey = process.env.YOUTUBE_STREAM_KEY;
  console.log(`  Looking for existing stream with key: ${knownKey}`);

  try {
    const listResp = await youtube.liveStreams.list({
      part: ["id", "snippet", "cdn", "status"],
      mine: true,
      maxResults: 50,
    });

    for (const stream of listResp.data.items || []) {
      const streamName = stream.cdn?.ingestionInfo?.streamName;
      if (streamName === knownKey) {
        console.log(`  Found stream: ${stream.snippet.title} (id: ${stream.id})`);
        return stream.id;
      }
    }
  } catch (e) {
    console.log(`  Error listing streams: ${e.message}`);
  }

  console.log("  No existing stream found. Creating a new stream...");
  const newStreamResp = await youtube.liveStreams.insert({
    part: ["snippet", "cdn", "contentDetails", "status"],
    requestBody: {
      snippet: {
        title: "AFC Lagos North Area HQ Stream",
        description: "Primary streaming key for Apostolic Faith Church, Lagos North Area Headquarters",
      },
      cdn: {
        ingestionType: "rtmp",
        resolution: "1080p",
        frameRate: "30fps",
      },
      contentDetails: {
        isReusable: true,
      },
    },
  });

  const newStream = newStreamResp.data;
  console.log(`  Created stream: ${newStream.id}`);
  console.log(
    `  Stream key: ${newStream.cdn?.ingestionInfo?.streamName}`,
  );
  console.log(
    "  IMPORTANT: Update OBS with this new stream key!",
  );
  return newStream.id;
}

async function createBroadcast(youtube, service, sundayDate, streamId) {
  const dateTitle = formatDateTitle(sundayDate);
  const title = `${dateTitle} ${service.name} - Apostolic Faith Church, Lagos North Area Headquarters`;
  const scheduledStartTime = buildScheduledTime(sundayDate, service.time);

  console.log(`\n  Creating: "${title}"`);
  console.log(`  Scheduled: ${scheduledStartTime}`);

  const broadcastResp = await youtube.liveBroadcasts.insert({
    part: ["snippet", "status", "contentDetails"],
    requestBody: {
      snippet: {
        title,
        scheduledStartTime,
        description: `${service.name} live from Apostolic Faith Church, Lagos North Area Headquarters. Join us for worship!`,
      },
      status: {
        privacyStatus: "public",
        selfDeclaredMadeForKids: false,
      },
      contentDetails: {
        enableAutoStart: true,
        enableAutoStop: false,
        enableDvr: true,
        recordFromStart: true,
        monitorStream: {
          enableMonitorStream: true,
        },
      },
    },
  });

  const broadcast = broadcastResp.data;
  console.log(`  Broadcast created: ${broadcast.id}`);

  const bindResp = await youtube.liveBroadcasts.bind({
    id: broadcast.id,
    part: ["id", "snippet", "contentDetails", "status"],
    streamId: streamId,
  });

  console.log(`  Bound to stream: ${streamId}`);

  try {
    await youtube.videos.update({
      part: ["snippet", "status"],
      requestBody: {
        id: broadcast.id,
        snippet: {
          categoryId: CATEGORY_MUSIC,
          title,
        },
        status: {
          selfDeclaredMadeForKids: false,
        },
      },
    });
    console.log(`  Category set: Music (10)`);
  } catch (e) {
    console.log(`  Note: Could not set category on video: ${e.message}`);
  }

  return broadcast;
}

async function addToPlaylist(youtube, broadcastId, playlistId) {
  if (!playlistId) {
    console.log("  No playlist ID configured, skipping playlist add.");
    return;
  }

  try {
    await youtube.playlistItems.insert({
      part: ["snippet"],
      requestBody: {
        snippet: {
          playlistId,
          resourceId: {
            kind: "youtube#video",
            videoId: broadcastId,
          },
        },
      },
    });
    console.log(`  Added to playlist: ${playlistId}`);
  } catch (e) {
    console.log(`  Failed to add to playlist ${playlistId}: ${e.message}`);
  }
}

async function main() {
  const args = process.argv.slice(2);
  const dryRun = args.includes("--dry-run") || args.includes("-n");

  if (dryRun) {
    console.log("=== DRY RUN MODE === (no broadcasts will be created)\n");
  } else {
    console.log("=== YouTube Live Stream Creator ===\n");
  }

  console.log(
    `AFC Lagos North Area HQ - Weekly Sunday Service Streams\n`,
  );

  const auth = getOAuth2Client();
  const youtube = google.youtube({ version: "v3", auth });

  const sundayDate = getNextSunday();
  console.log(`Target Sunday: ${sundayDate.toDateString()}\n`);

  console.log("Step 0: Check for existing broadcasts for this Sunday");
  const existing = await listExistingBroadcasts(youtube, sundayDate);
  if (existing.length > 0) {
    console.log(`  Found ${existing.length} existing broadcast(s):`);
    for (const e of existing) {
      console.log(`    - ${e.title} (${e.status}) ${e.url}`);
    }
    if (dryRun) {
      console.log("  Dry run would skip these.");
    } else {
      console.log("  Broadcasting already scheduled for this Sunday. Skipping.");
      console.log("  Delete existing broadcasts manually in YouTube Studio to re-create.");
      return;
    }
  } else {
    console.log("  No existing broadcasts for this Sunday.");
  }

  if (dryRun) {
    console.log("\nDry run: Would create the following broadcasts:");
    for (const service of SERVICES) {
      const dateTitle = formatDateTitle(sundayDate);
      const title = `${dateTitle} ${service.name} - Apostolic Faith Church, Lagos North Area Headquarters`;
      const scheduledStartTime = buildScheduledTime(sundayDate, service.time);
      console.log(`  - ${title}`);
      console.log(`    Scheduled: ${scheduledStartTime}`);
    }
    console.log("\nDry run complete. No changes made.");
    return;
  }

  console.log("\nStep 1: Locate or create stream resource");
  const streamId = await findOrCreateStream(youtube);

  console.log("\nStep 2: Create broadcasts for each service");

  const results = [];
  for (const service of SERVICES) {
    try {
      const broadcast = await createBroadcast(
        youtube,
        service,
        sundayDate,
        streamId,
      );

      const playlistId = process.env[service.envVar] || null;
      if (playlistId) {
        await addToPlaylist(youtube, broadcast.id, playlistId);
      }

      results.push({
        service: service.name,
        broadcastId: broadcast.id,
        title: broadcast.snippet.title,
        scheduled: broadcast.snippet.scheduledStartTime,
        url: `https://www.youtube.com/watch?v=${broadcast.id}`,
        success: true,
      });
    } catch (err) {
      console.error(`  ERROR creating ${service.name}: ${err.message}`);
      results.push({
        service: service.name,
        error: err.message,
        success: false,
      });
    }
  }

  console.log("\n=== Results ===\n");
  for (const r of results) {
    if (r.success) {
      console.log(`✓ ${r.service}`);
      console.log(`  Title: ${r.title}`);
      console.log(`  URL: ${r.url}`);
      console.log(`  Scheduled: ${r.scheduled}`);
    } else {
      console.log(`✗ ${r.service}: ${r.error}`);
    }
  }

  const successCount = results.filter((r) => r.success).length;
  console.log(
    `\nDone: ${successCount}/${results.length} streams created successfully.`,
  );

  if (successCount < results.length) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error("\nFatal error:", err.message);
  if (err.message.includes("invalid_grant")) {
    console.error("\nThe refresh token has expired or been revoked.");
    console.error("Delete .youtube-token.json and re-run youtube-auth.js");
  }
  process.exit(1);
});
