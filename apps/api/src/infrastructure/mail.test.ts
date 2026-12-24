import { createServer } from "node:net";
import type { Transporter } from "nodemailer";
import { afterEach, expect, it, vi } from "vitest";
import {
  createAdvisorSystemChangeMailer,
  createMailer,
  createProbationWarningMailer,
} from "./mail.js";

afterEach(() => vi.unstubAllEnvs());

it("delivers a reset code through the configured SMTP transport", async () => {
  let message = "";
  let recipient = "";
  let authenticated = false;
  const server = createServer((socket) => {
    socket.setEncoding("utf8");
    socket.write("220 localhost SMTP ready\r\n");
    let pending = "";
    let data = false;
    socket.on("data", (chunk) => {
      pending += chunk;
      while (pending.includes("\r\n")) {
        const end = pending.indexOf("\r\n");
        const line = pending.slice(0, end);
        pending = pending.slice(end + 2);
        if (data && line !== ".") {
          message += `${line}\r\n`;
          continue;
        }
        if (data) {
          data = false;
          socket.write("250 Message accepted\r\n");
        } else if (line.startsWith("EHLO"))
          socket.write("250-localhost\r\n250-AUTH PLAIN\r\n250 8BITMIME\r\n");
        else if (line.startsWith("AUTH PLAIN ")) {
          authenticated =
            line === `AUTH PLAIN ${Buffer.from("\0account\0secret").toString("base64")}`;
          socket.write(authenticated ? "235 Authenticated\r\n" : "535 Invalid credentials\r\n");
        } else if (line === "DATA") {
          data = true;
          socket.write("354 Send message\r\n");
        } else if (line === "QUIT") socket.end("221 Goodbye\r\n");
        else {
          if (line.startsWith("RCPT TO:")) recipient = line;
          socket.write("250 OK\r\n");
        }
      }
    });
  });
  server.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const address = server.address();
  vi.stubEnv("SMTP_HOST", "127.0.0.1");
  vi.stubEnv("SMTP_PORT", String(typeof address === "object" && address ? address.port : 0));
  vi.stubEnv("SMTP_SECURE", "false");
  vi.stubEnv("SMTP_USER", "account");
  vi.stubEnv("SMTP_PASSWORD", "secret");
  vi.stubEnv("SMTP_REQUIRE_TLS", "false");
  vi.stubEnv("SMTP_FROM", "Chronos <no-reply@chronos.example>");
  try {
    await createMailer()("advisor@chronos.example", "123456");
    expect(authenticated).toBe(true);
    expect(recipient).toBe("RCPT TO:<advisor@chronos.example>");
    expect(message).toContain("Subject: Reset your Chronos password");
    expect(message).toContain("123456");
    expect(message).toContain("5 minutes");
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

it.each([
  ["SMTP_PORT", "0"],
  ["SMTP_PORT", "not-a-port"],
  ["SMTP_SECURE", "yes"],
  ["SMTP_REQUIRE_TLS", "yes"],
])("rejects invalid %s configuration", (name, value) => {
  vi.stubEnv(name, value);
  expect(() => createMailer()).toThrow(name);
});

it("requires both SMTP credentials", () => {
  vi.stubEnv("SMTP_USER", "account");
  vi.stubEnv("SMTP_PASSWORD", "");
  expect(() => createAdvisorSystemChangeMailer()).toThrow("SMTP_USER and SMTP_PASSWORD");
});

it("rejects a server without STARTTLS when TLS is required", async () => {
  const server = createServer((socket) => {
    socket.write("220 localhost ready\r\n");
    socket.on("data", () => socket.write("250 localhost\r\n"));
  });
  server.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const address = server.address();
  vi.stubEnv("SMTP_HOST", "127.0.0.1");
  vi.stubEnv("SMTP_PORT", String(typeof address === "object" && address ? address.port : 0));
  vi.stubEnv("SMTP_SECURE", "false");
  vi.stubEnv("SMTP_REQUIRE_TLS", "true");
  vi.stubEnv("SMTP_USER", "");
  vi.stubEnv("SMTP_PASSWORD", "");
  try {
    await expect(createMailer()("advisor@chronos.example", "123456")).rejects.toThrow();
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

it("sends the probation warning to the university address with the required text", async () => {
  const sendMail = vi.fn().mockResolvedValue({});
  const sendEmail = createProbationWarningMailer({ sendMail } as unknown as Pick<
    Transporter,
    "sendMail"
  >);

  await sendEmail("test-student@student.chronos.example", "Test Student");

  expect(sendMail).toHaveBeenCalledTimes(1);
  const message = sendMail.mock.calls[0]![0] as { to: string; subject: string; text: string };
  expect(message.to).toBe("test-student@student.chronos.example");
  expect(message.subject).toMatch(/probation/i);
  expect(message.text).toContain("Dear Test Student");
  expect(message.text).toMatch(/academic probation for two consecutive semesters/);
  expect(message.text).toMatch(/probation during the following semester/);
  expect(message.text).toMatch(/termination from the university/);
});
