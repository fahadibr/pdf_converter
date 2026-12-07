"use client";

import { useState, type FormEvent } from "react";
import { ArrowRight, LoaderCircle } from "lucide-react";

type FormState = "idle" | "sending" | "success" | "error";

export function ContactForm() {
  const [state, setState] = useState<FormState>("idle");
  const [feedback, setFeedback] = useState("");

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    setState("sending");
    setFeedback("");

    try {
      const response = await fetch("/api/contact", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: data.get("name"),
          email: data.get("email"),
          subject: data.get("subject"),
          message: data.get("message"),
          website: data.get("website"),
        }),
        cache: "no-store",
      });
      const result: { error?: string } = await response.json();
      if (!response.ok) throw new Error(result.error || "We couldn’t send your message. Please try again.");

      form.reset();
      setState("success");
      setFeedback("Thanks for reaching out. Your message has been sent.");
    } catch (error) {
      setState("error");
      setFeedback(error instanceof Error ? error.message : "We couldn’t send your message. Please try again.");
    }
  }

  return (
    <form className="contact-form" onSubmit={handleSubmit}>
      <div className="contact-field-row">
        <label className="contact-field">
          <span>Your name</span>
          <input name="name" type="text" autoComplete="name" maxLength={100} required />
        </label>
        <label className="contact-field">
          <span>Email address</span>
          <input name="email" type="email" autoComplete="email" maxLength={254} required />
        </label>
      </div>
      <label className="contact-field">
        <span>Subject <small>(optional)</small></span>
        <input name="subject" type="text" maxLength={150} />
      </label>
      <label className="contact-field">
        <span>Message</span>
        <textarea name="message" rows={6} maxLength={5000} required />
      </label>

      <div className="contact-honeypot" aria-hidden="true">
        <label htmlFor="contact-website">Leave this field empty</label>
        <input id="contact-website" name="website" type="text" tabIndex={-1} autoComplete="off" />
      </div>

      <button className="contact-submit" type="submit" disabled={state === "sending"}>
        {state === "sending" ? (
          <><LoaderCircle className="contact-spinner" size={17} aria-hidden="true" /> Sending…</>
        ) : (
          <>Send message <ArrowRight size={16} aria-hidden="true" /></>
        )}
      </button>
      <p className={`contact-feedback ${state}`} role="status" aria-live="polite">
        {feedback}
      </p>
    </form>
  );
}
