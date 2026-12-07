import { randomUUID } from "node:crypto";

export type ContactEmail = {
  account: string;
  recipient: string;
  replyTo: string;
  subject: string;
  text: string;
  html: string;
};

export class GmailDeliveryError extends Error {
  constructor(
    message: string,
    readonly stage: "configuration" | "oauth" | "gmail_api",
    readonly status?: number,
    readonly providerCode?: string,
  ) {
    super(message);
    this.name = "GmailDeliveryError";
  }
}

function base64Lines(value: string) {
  const encoded = Buffer.from(value, "utf8").toString("base64");
  return encoded.match(/.{1,76}/g)?.join("\r\n") ?? "";
}

function encodedHeader(value: string) {
  const chunks: string[] = [];
  let chunk = "";
  let chunkBytes = 0;

  for (const character of value) {
    const size = Buffer.byteLength(character, "utf8");
    if (chunk && chunkBytes + size > 42) {
      chunks.push(chunk);
      chunk = "";
      chunkBytes = 0;
    }
    chunk += character;
    chunkBytes += size;
  }
  if (chunk) chunks.push(chunk);

  return chunks.map((part) => `=?UTF-8?B?${Buffer.from(part, "utf8").toString("base64")}?=`).join("\r\n ");
}

function makeRawMessage(email: ContactEmail) {
  const boundary = `pdfforge-${randomUUID()}`;
  const mime = [
    `From: PDFForge <${email.account}>`,
    `To: ${email.recipient}`,
    `Reply-To: ${email.replyTo}`,
    `Subject: ${encodedHeader(email.subject)}`,
    `Date: ${new Date().toUTCString()}`,
    "MIME-Version: 1.0",
    `Content-Type: multipart/alternative; boundary=\"${boundary}\"`,
    "",
    `--${boundary}`,
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    base64Lines(email.text),
    `--${boundary}`,
    "Content-Type: text/html; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    base64Lines(email.html),
    `--${boundary}--`,
    "",
  ].join("\r\n");

  return Buffer.from(mime, "utf8").toString("base64url");
}

function requireConfig() {
  const clientId = process.env.GOOGLE_CLIENT_ID?.trim();
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim();
  const refreshToken = process.env.GOOGLE_REFRESH_TOKEN?.trim();
  const account = process.env.GMAIL_USER?.trim().toLowerCase() || "devzelcode@gmail.com";
  const recipient = process.env.CONTACT_TO_EMAIL?.trim().toLowerCase() || account;

  if (!clientId || !clientSecret || !refreshToken || !account.endsWith("@gmail.com") || !recipient.endsWith("@gmail.com")) {
    throw new GmailDeliveryError("Gmail OAuth settings are incomplete or invalid.", "configuration");
  }

  return { clientId, clientSecret, refreshToken, account, recipient };
}

async function getAccessToken(clientId: string, clientSecret: string, refreshToken: string) {
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
      grant_type: "refresh_token",
    }),
    cache: "no-store",
    signal: AbortSignal.timeout(10_000),
  });

  const result = await response.json().catch(() => null) as { access_token?: unknown; error?: unknown } | null;
  if (!response.ok || typeof result?.access_token !== "string") {
    const safeErrorCodes = new Set([
      "invalid_client",
      "invalid_grant",
      "unauthorized_client",
      "invalid_request",
      "invalid_scope",
      "unsupported_grant_type",
    ]);
    const providerCode = typeof result?.error === "string" && safeErrorCodes.has(result.error)
      ? result.error
      : "unknown";
    throw new GmailDeliveryError("Google OAuth token refresh failed.", "oauth", response.status, providerCode);
  }

  return result.access_token;
}

export async function sendContactEmail(message: Omit<ContactEmail, "account" | "recipient">) {
  const { clientId, clientSecret, refreshToken, account, recipient } = requireConfig();
  const accessToken = await getAccessToken(clientId, clientSecret, refreshToken);
  const response = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      raw: makeRawMessage({ ...message, account, recipient }),
    }),
    cache: "no-store",
    signal: AbortSignal.timeout(10_000),
  });

  if (!response.ok) {
    throw new GmailDeliveryError("Gmail API rejected the contact email.", "gmail_api", response.status);
  }
}
