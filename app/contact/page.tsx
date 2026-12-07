import type { Metadata } from "next";
import { Mail, ShieldCheck } from "lucide-react";
import { ContactForm } from "@/components/contact/contact-form";

export const metadata: Metadata = {
  title: "Contact PDFForge",
  description: "Contact PDFForge support about document conversion or your account.",
  alternates: { canonical: "/contact" },
};

export const dynamic = "force-dynamic";

export default function ContactPage() {
  const configuredEmail = process.env.SUPPORT_EMAIL?.trim() || "devzelcode@gmail.com";
  const email = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(configuredEmail) ? configuredEmail : "devzelcode@gmail.com";

  return (
    <main id="main-content" className="contact-page page-shell">
      <div className="contact-layout">
        <section className="contact-intro" aria-labelledby="contact-title">
          <span className="section-kicker">WE’RE HERE TO HELP</span>
          <h1 id="contact-title">Let’s talk.</h1>
          <p className="contact-lede">
            Have a question or need help with a conversion? Send us a note and we’ll get back to you.
          </p>
          <a className="contact-email" href={`mailto:${email}`}>
            <span className="contact-icon"><Mail size={18} aria-hidden="true" /></span>
            <span><small>Email us directly</small><strong>{email}</strong></span>
          </a>
          <div className="contact-privacy">
            <ShieldCheck size={17} aria-hidden="true" />
            <p>Please don’t include document contents or sensitive information in your message.</p>
          </div>
        </section>
        <section className="contact-card" aria-label="Send a message to PDFForge support">
          <h2>Send us a message</h2>
          <p className="contact-card-copy">We usually reply within one business day.</p>
          <ContactForm />
        </section>
      </div>
    </main>
  );
}
