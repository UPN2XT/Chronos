import { emailDomain } from "./config.js";
import nodemailer, { type Transporter } from "nodemailer";

function smtpBoolean(name: string, defaultValue = false) {
  const value = process.env[name];
  if (value === undefined || value === "") return defaultValue;
  if (value === "true") return true;
  if (value === "false") return false;
  throw new Error(`${name} must be true or false.`);
}

const sender = () => process.env.SMTP_FROM ?? `Chronos <no-reply@${emailDomain("staff")}>`;

function createTransport() {
  const port = Number(process.env.SMTP_PORT ?? 1025);
  if (!Number.isInteger(port) || port < 1 || port > 65535)
    throw new Error("SMTP_PORT must be a valid TCP port.");
  const user = process.env.SMTP_USER;
  const password = process.env.SMTP_PASSWORD;
  if (Boolean(user) !== Boolean(password))
    throw new Error("Set both SMTP_USER and SMTP_PASSWORD, or neither.");
  return nodemailer.createTransport({
    host: process.env.SMTP_HOST ?? "127.0.0.1",
    port,
    secure: smtpBoolean("SMTP_SECURE"),
    requireTLS: smtpBoolean("SMTP_REQUIRE_TLS"),
    ...(user && password ? { auth: { user, pass: password } } : {}),
    connectionTimeout: 5_000,
    greetingTimeout: 5_000,
    socketTimeout: 10_000,
  });
}

export async function verifyMailTransport() {
  await createTransport().verify();
}

export function createMailer() {
  const transport = createTransport();
  return async (email: string, otp: string) => {
    await transport.sendMail({
      from: sender(),
      to: email,
      subject: "Reset your Chronos password",
      text: `Your Chronos password reset code is ${otp}. It expires in 5 minutes and can be used once. If you did not request this, ignore this email.`,
    });
  };
}

export type AdvisorSystemChange = "added" | "removed";

export function createAdvisorSystemChangeMailer() {
  const transport = createTransport();
  return async (email: string, fullName: string, change: AdvisorSystemChange) => {
    const added = change === "added";
    const subject = added
      ? "Added to System: Chronos Advisor Access"
      : "Removed from System: Chronos Advisor Access";
    const text = added
      ? `Hello ${fullName},\n\nYou have been added to the Chronos advising system as an advisor. Sign in with your university email (${email}) to access advising workflows.\n\nChronos Academic Operations`
      : `Hello ${fullName},\n\nYou have been removed from the Chronos advising system. Your advisor access has been deactivated. If you believe this is a mistake, please contact your coordinator.\n\nChronos Academic Operations`;

    await transport.sendMail({
      from: sender(),
      to: email,
      subject,
      text,
    });
  };
}

// The transport is injectable so tests can capture the message without sending mail.
export function createProbationWarningMailer(
  transport: Pick<Transporter, "sendMail"> = createTransport(),
) {
  return async (email: string, fullName: string) => {
    const subject = "Academic Probation Warning - Chronos";

    const text = `Dear ${fullName},

Our records indicate that you have remained on academic probation for two consecutive semesters.

Please be advised that if you remain on academic probation during the following semester, you may be subject to termination from the university.

We strongly encourage you to contact your academic advisor to discuss your academic standing and the steps you can take to improve your performance.

Kind regards,
Chronos Academic Operations`;

    await transport.sendMail({
      from: sender(),
      to: email,
      subject,
      text,
    });
  };
}
