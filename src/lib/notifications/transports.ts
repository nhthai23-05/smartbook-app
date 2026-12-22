import nodemailer from "nodemailer";

// Where messages go. Email uses SMTP (for example Gmail with an app password); SMS is simulated:
// nothing leaves the machine, the message is only logged and given a reference.

export type EmailMessage = { to: string; subject: string; text: string };
export type EmailTransport = { send(message: EmailMessage): Promise<{ ref: string }> };
export type SmsTransport = { send(message: { to: string; text: string }): Promise<{ ref: string }> };

export function smtpConfigured(env: Record<string, string | undefined> = process.env) {
  return Boolean(env.SMTP_HOST && env.SMTP_FROM);
}

/** An SMTP transport from SMTP_* variables, or null when none is configured. */
export function createSmtpTransport(env: Record<string, string | undefined> = process.env): EmailTransport | null {
  if (!smtpConfigured(env)) return null;
  const port = Number(env.SMTP_PORT) || 587;
  const mailer = nodemailer.createTransport({
    host: env.SMTP_HOST,
    port,
    secure: env.SMTP_SECURE ? env.SMTP_SECURE === "true" : port === 465,
    auth: env.SMTP_USER ? { user: env.SMTP_USER, pass: env.SMTP_PASSWORD ?? "" } : undefined,
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
  });
  return {
    async send(message) {
      const info = await mailer.sendMail({ from: env.SMTP_FROM, to: message.to, subject: message.subject, text: message.text });
      return { ref: String(info.messageId ?? "smtp") };
    },
  };
}

/** "SmartBook <mail@example.com>" -> { name, email }; a bare address has no name. */
function parseSender(value: string) {
  const match = /^\s*(.*?)\s*<([^<>]+)>\s*$/.exec(value);
  return match ? { name: match[1].replace(/^"|"$/g, "") || undefined, email: match[2].trim() } : { name: undefined, email: value.trim() };
}

/**
 * Email over HTTPS through Brevo's API. Railway's Free, Trial and Hobby plans block SMTP, so this is
 * the way to send mail from there. The sender address must be verified in the Brevo account.
 */
export function createBrevoTransport(
  env: Record<string, string | undefined> = process.env,
  doFetch: typeof fetch = (input, init) => fetch(input, init),
): EmailTransport | null {
  const apiKey = env.BREVO_API_KEY;
  const from = env.EMAIL_FROM || env.SMTP_FROM;
  if (!apiKey || !from) return null;
  const sender = parseSender(from);
  return {
    async send(message) {
      const response = await doFetch("https://api.brevo.com/v3/smtp/email", {
        method: "POST",
        headers: { "api-key": apiKey, "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify({
          sender: sender.name ? { name: sender.name, email: sender.email } : { email: sender.email },
          to: [{ email: message.to }],
          subject: message.subject,
          textContent: message.text,
        }),
        signal: AbortSignal.timeout(15_000),
      });
      const body = (await response.json().catch(() => ({}))) as { messageId?: string; message?: string; code?: string };
      if (!response.ok) throw new Error(`brevo ${response.status}: ${body.message ?? body.code ?? "request failed"}`);
      return { ref: String(body.messageId ?? "brevo") };
    },
  };
}

/** HTTPS email (Brevo) when BREVO_API_KEY is set, otherwise SMTP, otherwise nothing: mail stays queued. */
export function createEmailTransport(env: Record<string, string | undefined> = process.env): EmailTransport | null {
  return createBrevoTransport(env) ?? createSmtpTransport(env);
}

/** The simulated SMS provider: records the text in the log and returns a reference. */
export function createSimulatedSms(log: (line: string) => void = (line) => console.info(line)): SmsTransport {
  let counter = 0;
  return {
    async send(message) {
      counter += 1;
      const ref = `SIM-SMS-${Date.now().toString(36).toUpperCase()}-${counter}`;
      log(`[sms:simulated] ${ref} -> ${message.to}: ${message.text}`);
      return { ref };
    },
  };
}
