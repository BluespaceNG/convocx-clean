import "dotenv/config";
import { google } from "googleapis";
import { readFileSync, writeFileSync, existsSync } from "fs";
import { resolve, dirname } from "path";
import { fileURLToPath } from "url";
import readline from "readline";

const __dirname = dirname(fileURLToPath(import.meta.url));
const TOKEN_PATH = resolve(__dirname, "..", ".youtube-token.json");

const SCOPES = [
  "https://www.googleapis.com/auth/youtube",
  "https://www.googleapis.com/auth/youtube.force-ssl",
];

function getOAuth2Client() {
  const clientId = process.env.YOUTUBE_CLIENT_ID;
  const clientSecret = process.env.YOUTUBE_CLIENT_SECRET;
  const redirectUri =
    process.env.YOUTUBE_REDIRECT_URI || "http://localhost:3000/oauth2callback";

  if (!clientId || !clientSecret) {
    console.error(
      "Missing YOUTUBE_CLIENT_ID or YOUTUBE_CLIENT_SECRET in .env"
    );
    console.error(
      "Set up a Google Cloud project with YouTube Data API v3 enabled,",
    );
    console.error(
      "create an OAuth 2.0 Client ID (Web application), and add the values to your .env file.",
    );
    process.exit(1);
  }

  return new google.auth.OAuth2(clientId, clientSecret, redirectUri);
}

async function promptAuthCode(oAuth2Client) {
  const authUrl = oAuth2Client.generateAuthUrl({
    access_type: "offline",
    scope: SCOPES,
    prompt: "consent",
  });

  console.log("\n=== YouTube OAuth Setup ===\n");
  console.log("1. Open this URL in your browser:\n");
  console.log(authUrl);
  console.log("\n2. Sign in with the church YouTube account (@afcokearo)");
  console.log("3. Grant all requested permissions");
  console.log("4. Copy the authorization code from the redirect URL\n");
  console.log(
    "   (The URL will look like: http://localhost:3000/oauth2callback?code=...)",
  );
  console.log("   Copy everything after 'code=' until the '&' or end of URL\n");

  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });

  return new Promise((resolve) => {
    rl.question("Paste the authorization code here: ", (code) => {
      rl.close();
      resolve(code.trim());
    });
  });
}

async function main() {
  console.log("YouTube OAuth Token Setup");
  console.log("=========================\n");

  if (existsSync(TOKEN_PATH)) {
    console.log(`Existing token found at ${TOKEN_PATH}`);
    try {
      const tokenData = JSON.parse(readFileSync(TOKEN_PATH, "utf-8"));
      if (tokenData.refresh_token) {
        console.log("Refresh token already exists. No re-auth needed.\n");
        console.log("To re-authenticate, delete .youtube-token.json and re-run.");
        console.log(`Expiry: ${tokenData.expiry_date ? new Date(tokenData.expiry_date).toISOString() : "unknown"}`);
        process.exit(0);
      }
    } catch (e) {
      console.log("Token file exists but is invalid. Re-authenticating...\n");
    }
  }

  const oAuth2Client = getOAuth2Client();
  const code = await promptAuthCode(oAuth2Client);

  if (!code) {
    console.error("No authorization code provided.");
    process.exit(1);
  }

  console.log("\nExchanging code for tokens...");
  try {
    const { tokens } = await oAuth2Client.getToken(code);
    console.log("Tokens received.");

    writeFileSync(TOKEN_PATH, JSON.stringify(tokens, null, 2), {
      mode: 0o600,
    });

    console.log(`\nToken saved to ${TOKEN_PATH}`);
    console.log("Refresh token:", tokens.refresh_token ? "✓ obtained" : "✗ missing (re-run with a fresh auth URL)");
    console.log("\nAdd this to your .env file if not already present:");
    console.log(`YOUTUBE_REFRESH_TOKEN=${tokens.refresh_token || ""}`);
    console.log("\nSetup complete. You can now run create-youtube-streams.js");
  } catch (err) {
    console.error("Failed to exchange code for tokens:", err.message);
    process.exit(1);
  }
}

main().catch((err) => {
  console.error("Auth setup failed:", err);
  process.exit(1);
});
