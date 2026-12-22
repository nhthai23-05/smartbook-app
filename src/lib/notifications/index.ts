import "server-only";
import { queueReminders } from "./reminders";
import { createEmailTransport, createSimulatedSms, type EmailTransport, type SmsTransport } from "./transports";
import { deliverPending } from "./worker";

let smtp: EmailTransport | null | undefined;
let sms: SmsTransport | undefined;

/**
 * Queues the reminders that are due and sends what is waiting (C_Notification). Without SMTP
 * settings, e-mails stay queued and only the simulated SMS channel runs.
 */
export async function runNotifications(options: { now?: Date; email?: EmailTransport | null; sms?: SmsTransport } = {}) {
  if (smtp === undefined) smtp = createEmailTransport();
  sms ??= createSimulatedSms();
  const reminders = await queueReminders(options.now);
  const delivery = await deliverPending({
    email: options.email === undefined ? smtp : options.email,
    sms: options.sms ?? sms,
    now: options.now,
  });
  return { reminders, delivery };
}
