import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { RATE_LIMIT_MAX, RATE_LIMIT_WINDOW_MS } from "@/lib/server/config";
import { GmailDeliveryError, sendContactEmail } from "@/lib/server/gmail";
import { consumeRateLimit } from "@/lib/server/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_CONTACT_BODY_BYTES = 32 * 1024;
const MAX_NAME_LENGTH = 100;
const MAX_EMAIL_LENGTH = 254;
const MAX_SUBJECT_LENGTH = 150;
const MAX_MESSAGE_LENGTH = 5000;
const EMAIL_PATTERN = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;

type ContactPayload = {
  name?: unknown;
  email?: unknown;
  subject?: unknown;
  message?: unknown;
  website?: unknown;
};

class BodyTooLargeError extends Error {}

function jsonResponse(body: Record<string, string>, status: number, requestId: string, headers?: HeadersInit) {
  return NextResponse.json(body, {
    status,
    headers: {
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "X-Request-Id": requestId,
      ...headers,
    },
  });
}

function getAllowedOrigins(request: NextRequest) {
  const origins = new Set<string>();
  const configuredSiteUrl = process.env.NEXT_PUBLIC_SITE_URL;

  if (configuredSiteUrl) origins.add(new URL(configuredSiteUrl).origin);

  const host = request.headers.get("host");
  if (host) {
    const forwardedProtocol = request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim();
    const protocol = forwardedProtocol === "https" || forwardedProtocol === "http"
      ? forwardedProtocol
      : new URL(request.url).protocol.slice(0, -1);
    origins.add(new URL(`${protocol}://${host}`).origin);
  }

  return origins;
}

async function readBoundedBody(request: NextRequest) {
  const declaredLength = Number(request.headers.get("content-length"));
  if (Number.isFinite(declaredLength) && declaredLength > MAX_CONTACT_BODY_BYTES) {
    throw new BodyTooLargeError();
  }

  if (!request.body) throw new SyntaxError("Missing request body");

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    totalBytes += value.byteLength;
    if (totalBytes > MAX_CONTACT_BODY_BYTES) {
      await reader.cancel();
      throw new BodyTooLargeError();
    }
    chunks.push(value);
  }

  const bytes = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
}

const HTML_ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (character) => HTML_ESCAPES[character] ?? character);
}

function isValidEmail(value: string) {
  return value.length <= MAX_EMAIL_LENGTH && EMAIL_PATTERN.test(value);
}

export async function POST(request: NextRequest) {
  const requestId = randomUUID();

  try {
    const origin = request.headers.get("origin");
    if (!origin || !getAllowedOrigins(request).has(new URL(origin).origin)) {
      return jsonResponse({ error: "This request could not be verified." }, 403, requestId);
    }
    if (request.headers.get("sec-fetch-site") === "cross-site") {
      return jsonResponse({ error: "This request could not be verified." }, 403, requestId);
    }
  } catch {
    console.error(`[${requestId}] Contact origin or site URL is invalid.`);
    return jsonResponse({ error: "The contact service is temporarily unavailable. Please try again." }, 503, requestId);
  }

  if (!(request.headers.get("content-type") || "").toLowerCase().startsWith("application/json")) {
    return jsonResponse({ error: "Send your message as JSON." }, 415, requestId);
  }

  const clientIp = request.headers.get("x-real-ip")
    ?? request.headers.get("x-forwarded-for")?.split(",")[0]?.trim()
    ?? "unknown";
  const limit = consumeRateLimit(`contact:${clientIp.slice(0, 100)}`);
  if (!limit.allowed) {
    return jsonResponse({ error: "You’ve sent several messages recently. Please try again shortly." }, 429, requestId, {
      "Retry-After": String(limit.retryAfterSeconds),
      "X-RateLimit-Limit": String(RATE_LIMIT_MAX),
      "X-RateLimit-Remaining": "0",
      "X-RateLimit-Reset": String(Math.ceil((Date.now() + limit.retryAfterSeconds * 1000) / 1000)),
      "X-RateLimit-Window": String(RATE_LIMIT_WINDOW_MS),
    });
  }

  let payload: ContactPayload;
  try {
    payload = JSON.parse(await readBoundedBody(request)) as ContactPayload;
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) throw new SyntaxError("Invalid JSON");
  } catch (error) {
    if (error instanceof BodyTooLargeError) {
      return jsonResponse({ error: "Your message is too large. Please shorten it and try again." }, 413, requestId);
    }
    return jsonResponse({ error: "Please check the form and try again." }, 400, requestId);
  }

  // Quietly discard automated submissions that fill the off-screen honeypot.
  if (typeof payload.website === "string" && payload.website.trim()) {
    return jsonResponse({ message: "Your message has been sent." }, 200, requestId);
  }

  const name = typeof payload.name === "string" ? payload.name.trim() : "";
  const email = typeof payload.email === "string" ? payload.email.trim() : "";
  const subject = typeof payload.subject === "string" ? payload.subject.trim() : "";
  const message = typeof payload.message === "string" ? payload.message.trim() : "";

  if (!name || name.length > MAX_NAME_LENGTH || /[\r\n\u0000-\u001f]/.test(name)) {
    return jsonResponse({ error: "Enter a name of 100 characters or fewer." }, 400, requestId);
  }
  if (!isValidEmail(email)) {
    return jsonResponse({ error: "Enter a valid email address." }, 400, requestId);
  }
  if (subject.length > MAX_SUBJECT_LENGTH || /[\r\n\u0000-\u001f]/.test(subject)) {
    return jsonResponse({ error: "Keep the subject to 150 characters or fewer." }, 400, requestId);
  }
  if (!message || message.length > MAX_MESSAGE_LENGTH) {
    return jsonResponse({ error: "Enter a message of 5,000 characters or fewer." }, 400, requestId);
  }

  const emailSubject = subject ? `PDFForge contact: ${subject}` : "New PDFForge contact message";
  const text = [
    `Name: ${name}`,
    `Email: ${email}`,
    `Subject: ${subject || "(none)"}`,
    "",
    message,
  ].join("\n");
  const html = [
    `<p><strong>Name:</strong> ${escapeHtml(name)}</p>`,
    `<p><strong>Email:</strong> ${escapeHtml(email)}</p>`,
    `<p><strong>Subject:</strong> ${escapeHtml(subject || "(none)")}</p>`,
    `<p>${escapeHtml(message).replace(/\n/g, "<br>")}</p>`,
  ].join("\n");

  try {
    await sendContactEmail({ replyTo: email, subject: emailSubject, text, html });
    return jsonResponse({ message: "Your message has been sent." }, 200, requestId);
  } catch (error) {
    if (error instanceof GmailDeliveryError) {
      const details = [
        error.status ? `HTTP ${error.status}` : undefined,
        error.providerCode ? `Google ${error.providerCode}` : undefined,
      ].filter(Boolean).join(", ");
      console.error(`[${requestId}] Gmail delivery failed at ${error.stage}${details ? ` (${details})` : ""}.`);
      if (error.stage === "configuration") {
        return jsonResponse({ error: "The Gmail contact service is not configured yet. Please email devzelcode@gmail.com directly." }, 503, requestId);
      }
    } else {
      console.error(`[${requestId}] Gmail delivery failed:`, error instanceof Error ? error.name : "Unknown error");
    }
    return jsonResponse({ error: "We couldn’t send your message right now. Please try again or email devzelcode@gmail.com." }, 502, requestId);
  }
}
