import http2 from "node:http2";
import { importPKCS8, SignJWT } from "jose";

/**
 * Minimal Apple Push Notification service (APNs) sender.
 *
 * Uses token-based auth (.p8 key) over HTTP/2 — no extra dependencies.
 * Configure with environment variables (Vercel → Settings → Environment
 * Variables). If any required variable is missing, sending is a silent
 * no-op so the app keeps working before push is set up.
 *
 *   APNS_KEY_ID       10-character Key ID of the .p8 key
 *   APNS_TEAM_ID      10-character Apple Developer Team ID
 *   APNS_PRIVATE_KEY  Full contents of the .p8 file (BEGIN/END lines included)
 *   APNS_BUNDLE_ID    Optional, defaults to com.royalwellness.app
 *   APNS_HOST         Optional, defaults to api.push.apple.com (App Store and
 *                     TestFlight builds). Use api.sandbox.push.apple.com only
 *                     for builds run straight from Xcode.
 */

export interface ApnsMessage {
  body: string;
  title?: string;
  /** In-app path to open when the notification is tapped, e.g. /posts/abc */
  url?: string;
}

export type ApnsResult = "sent" | "invalid-token" | "failed" | "disabled";

const DEFAULT_BUNDLE_ID = "com.royalwellness.app";
const DEFAULT_HOST = "api.push.apple.com";
// Apple accepts a token for up to 60 minutes; refresh well before that.
const JWT_TTL_MS = 45 * 60 * 1000;

let cachedJwt: { token: string; createdAt: number } | null = null;

function config() {
  const keyId = process.env.APNS_KEY_ID?.trim();
  const teamId = process.env.APNS_TEAM_ID?.trim();
  // Vercel may store multi-line values with literal "\n" — normalise them.
  const privateKey = process.env.APNS_PRIVATE_KEY?.replace(/\\n/g, "\n").trim();
  if (!keyId || !teamId || !privateKey) return null;
  return {
    keyId,
    teamId,
    privateKey,
    bundleId: process.env.APNS_BUNDLE_ID?.trim() || DEFAULT_BUNDLE_ID,
    host: process.env.APNS_HOST?.trim() || DEFAULT_HOST,
  };
}

export function isPushConfigured(): boolean {
  return config() !== null;
}

async function providerToken(cfg: NonNullable<ReturnType<typeof config>>) {
  if (cachedJwt && Date.now() - cachedJwt.createdAt < JWT_TTL_MS) {
    return cachedJwt.token;
  }
  const key = await importPKCS8(cfg.privateKey, "ES256");
  const token = await new SignJWT({})
    .setProtectedHeader({ alg: "ES256", kid: cfg.keyId })
    .setIssuer(cfg.teamId)
    .setIssuedAt()
    .sign(key);
  cachedJwt = { token, createdAt: Date.now() };
  return token;
}

/** Send one notification to one device token. Never throws. */
export async function sendApns(
  deviceToken: string,
  message: ApnsMessage
): Promise<ApnsResult> {
  const cfg = config();
  if (!cfg) return "disabled";

  let jwt: string;
  try {
    jwt = await providerToken(cfg);
  } catch (err) {
    console.error("[apns] could not sign token — check APNS_PRIVATE_KEY", err);
    return "failed";
  }

  const payload = JSON.stringify({
    aps: {
      alert: message.title
        ? { title: message.title, body: message.body }
        : { body: message.body },
      sound: "default",
    },
    ...(message.url ? { url: message.url } : {}),
  });

  return new Promise<ApnsResult>((resolve) => {
    let settled = false;
    const finish = (result: ApnsResult) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };

    const client = http2.connect(`https://${cfg.host}`);
    client.on("error", (err) => {
      console.error("[apns] connection error", err);
      finish("failed");
    });
    client.setTimeout(10_000, () => {
      client.close();
      finish("failed");
    });

    const req = client.request({
      ":method": "POST",
      ":path": `/3/device/${deviceToken}`,
      authorization: `bearer ${jwt}`,
      "apns-topic": cfg.bundleId,
      "apns-push-type": "alert",
      "apns-priority": "10",
      "content-type": "application/json",
    });

    let status = 0;
    let responseBody = "";
    req.setEncoding("utf8");
    req.on("response", (headers) => {
      status = Number(headers[":status"]);
    });
    req.on("data", (chunk) => {
      responseBody += chunk;
    });
    req.on("end", () => {
      client.close();
      if (status === 200) return finish("sent");
      let reason = "";
      try {
        reason = JSON.parse(responseBody).reason ?? "";
      } catch {
        // empty body
      }
      // The phone uninstalled the app or the token is stale.
      if (
        status === 410 ||
        reason === "BadDeviceToken" ||
        reason === "Unregistered" ||
        reason === "DeviceTokenNotForTopic"
      ) {
        return finish("invalid-token");
      }
      console.error(`[apns] send failed: ${status} ${reason}`);
      finish("failed");
    });
    req.on("error", (err) => {
      client.close();
      console.error("[apns] request error", err);
      finish("failed");
    });

    req.end(payload);
  });
}
