import "dotenv/config";
import express, { type NextFunction, type Request, type Response } from "express";
import { Prisma, PrismaClient, type Alert as AlertRecord, type StaffCredential } from "@prisma/client";
import nodemailer from "nodemailer";
import webpush from "web-push";
import {
  createHmac,
  randomBytes,
  scryptSync,
  timingSafeEqual,
} from "node:crypto";
import { fileURLToPath } from "node:url";
import path from "node:path";

const prisma = new PrismaClient();
const app = express();
const port = Number(process.env.PORT ?? 4000);
const sessionSecret = process.env.SESSION_SECRET ?? randomBytes(32).toString("hex");
const pinAttempts = new Map<string, { count: number; resetAt: number }>();
const webDirectory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../dist");

declare global {
  namespace Express {
    interface Request {
      staff?: StaffCredential;
    }
  }
}

app.use(express.json({ limit: "1mb" }));

function hashPin(pin: string, salt: string) {
  return scryptSync(pin, salt, 64).toString("hex");
}

function verifyPin(pin: string, stored: string) {
  const [salt, expectedHex] = stored.split(":");
  if (!salt || !expectedHex || !/^\d{4}$/.test(pin)) return false;
  const actual = Buffer.from(hashPin(pin, salt), "hex");
  const expected = Buffer.from(expectedHex, "hex");
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

function signSession(staff: StaffCredential) {
  const payload = Buffer.from(
    JSON.stringify({ sub: staff.id, exp: Date.now() + 8 * 60 * 60 * 1000 }),
  ).toString("base64url");
  const signature = createHmac("sha256", sessionSecret).update(payload).digest("base64url");
  return `${payload}.${signature}`;
}

async function authenticate(req: Request, res: Response, next: NextFunction) {
  const [scheme, token] = (req.header("authorization") ?? "").split(" ");
  if (scheme !== "Bearer" || !token) {
    res.status(401).json({ error: "Switch staff to continue with a verified session." });
    return;
  }
  const [payload, signature] = token.split(".");
  if (!payload || !signature) {
    res.status(401).json({ error: "Your session is invalid. Switch staff and try again." });
    return;
  }
  const expected = createHmac("sha256", sessionSecret).update(payload).digest();
  let actual: Buffer;
  try {
    actual = Buffer.from(signature, "base64url");
  } catch {
    res.status(401).json({ error: "Your session is invalid. Switch staff and try again." });
    return;
  }
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
    res.status(401).json({ error: "Your session is invalid. Switch staff and try again." });
    return;
  }
  let claims: { sub: string; exp: number };
  try {
    claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as {
      sub: string;
      exp: number;
    };
  } catch {
    res.status(401).json({ error: "Your session is invalid. Switch staff and try again." });
    return;
  }
  if (!claims.sub || claims.exp <= Date.now()) {
    res.status(401).json({ error: "Your session has expired. Switch staff and try again." });
    return;
  }
  const staff = await prisma.staffCredential.findUnique({ where: { id: claims.sub } });
  if (!staff) {
    res.status(401).json({ error: "This staff badge is no longer active." });
    return;
  }
  req.staff = staff;
  next();
}

function validatePinAttempt(key: string) {
  const now = Date.now();
  const attempt = pinAttempts.get(key);
  if (!attempt || attempt.resetAt <= now) {
    pinAttempts.set(key, { count: 1, resetAt: now + 60_000 });
    return true;
  }
  if (attempt.count >= 6) return false;
  attempt.count += 1;
  return true;
}

async function vapidKeys() {
  const publicKey = process.env.VAPID_PUBLIC_KEY;
  const privateKey = process.env.VAPID_PRIVATE_KEY;
  if (publicKey && privateKey) return { publicKey, privateKey };
  if (publicKey || privateKey) {
    throw new Error("Configure both VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY.");
  }
  const existing = await prisma.appConfig.findUnique({ where: { key: "vapid" } });
  if (existing) return JSON.parse(existing.value) as { publicKey: string; privateKey: string };
  const generated = webpush.generateVAPIDKeys();
  await prisma.appConfig.create({
    data: { key: "vapid", value: JSON.stringify(generated) },
  });
  return generated;
}

async function sendPush(alert: { id: string; title: string; description: string; type: string }) {
  const keys = await vapidKeys();
  webpush.setVapidDetails(
    process.env.VAPID_SUBJECT ?? "mailto:compliance@example.org",
    keys.publicKey,
    keys.privateKey,
  );
  const subscriptions = await prisma.pushSubscriptionRecord.findMany();
  const payload = JSON.stringify({
    title: alert.title,
    body: alert.description,
    type: alert.type,
    url: `/?view=alerts&type=${encodeURIComponent(alert.type)}`,
  });
  await Promise.all(
    subscriptions.map(async (subscription) => {
      try {
        await webpush.sendNotification(
          {
            endpoint: subscription.endpoint,
            keys: { p256dh: subscription.p256dh, auth: subscription.auth },
          },
          payload,
        );
        await prisma.notificationDelivery.create({
          data: {
            alertId: alert.id,
            subscriptionId: subscription.id,
            deviceLabel: subscription.deviceLabel,
            status: "sent",
            channel: "web-push",
          },
        });
      } catch (error) {
        const statusCode =
          typeof error === "object" && error !== null && "statusCode" in error
            ? Number(error.statusCode)
            : 0;
        const expired = statusCode === 404 || statusCode === 410;
        await prisma.notificationDelivery.create({
          data: {
            alertId: alert.id,
            subscriptionId: subscription.id,
            deviceLabel: subscription.deviceLabel,
            status: expired ? "expired" : "failed",
            channel: "web-push",
            error: expired
              ? `Push subscription expired (${statusCode}).`
              : `Push delivery failed (${statusCode || "unknown status"}).`,
          },
        });
        if (expired) {
          await prisma.pushSubscriptionRecord.delete({ where: { id: subscription.id } });
        } else {
          console.error(`Web Push delivery failed for alert ${alert.id} (status ${statusCode || "unknown"}).`);
        }
      }
    }),
  );
}

function smtpConfiguration() {
  const host = process.env.SMTP_HOST?.trim();
  const from = process.env.SMTP_FROM?.trim();
  const user = process.env.SMTP_USER?.trim();
  const pass = process.env.SMTP_PASS;
  const enabled = Boolean(host || from || user || pass);
  if (!enabled) return null;
  if (!host || !from) throw new Error("SMTP_HOST and SMTP_FROM are required to enable email alerts.");
  if (Boolean(user) !== Boolean(pass)) throw new Error("Configure both SMTP_USER and SMTP_PASS, or neither.");
  const port = Number(process.env.SMTP_PORT ?? "587");
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("SMTP_PORT must be a valid TCP port.");
  }
  const secureValue = process.env.SMTP_SECURE ?? "false";
  if (!["true", "false"].includes(secureValue.toLowerCase())) {
    throw new Error("SMTP_SECURE must be true or false.");
  }
  return {
    host,
    from,
    port,
    secure: secureValue.toLowerCase() === "true",
    auth: user ? { user, pass } : undefined,
  };
}

async function sendEmail(alert: { id: string; title: string; description: string; type: string }) {
  const configuration = smtpConfiguration();
  if (!configuration) return;
  const recipients = await prisma.staffCredential.findMany({
    where: { email: { not: null } },
    select: { id: true, badgeId: true, role: true, email: true },
  });
  if (recipients.length === 0) return;
  const transporter = nodemailer.createTransport({
    host: configuration.host,
    port: configuration.port,
    secure: configuration.secure,
    auth: configuration.auth,
  });
  const baseUrl = process.env.PUBLIC_APP_URL ?? `http://localhost:${port}`;
  await Promise.all(recipients.map(async (recipient) => {
    let status = "sent";
    let errorMessage: string | null = null;
    try {
      await transporter.sendMail({
        from: configuration.from,
        to: recipient.email!,
        subject: `VivaComply alert: ${alert.title}`,
        text: `${alert.description}\n\nOpen the alert outbox: ${baseUrl}/?view=alerts\n\nPlease follow your facility SOP and confirm actions with the responsible staff.`,
      });
    } catch (error) {
      status = "failed";
      errorMessage = "SMTP delivery failed.";
      console.error(
        `SMTP delivery failed for alert ${alert.id} and badge ${recipient.badgeId} (${error instanceof Error ? error.name : "unknown error"}).`,
      );
    }
    await prisma.notificationDelivery.create({
      data: {
        alertId: alert.id,
        deviceLabel: `Staff email · ${recipient.badgeId}`,
        status,
        channel: "email",
        error: errorMessage,
      },
    });
  }));
}

async function createAlert(input: {
  sourceKey: string;
  type: string;
  title: string;
  description: string;
  severity: string;
}) {
  const existing = await prisma.alert.findUnique({ where: { sourceKey: input.sourceKey } });
  if (existing) return existing;
  let alert: AlertRecord;
  try {
    alert = await prisma.alert.create({ data: input });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      const createdByAnotherCheck = await prisma.alert.findUnique({ where: { sourceKey: input.sourceKey } });
      if (createdByAnotherCheck) return createdByAnotherCheck;
    }
    throw error;
  }
  await Promise.all([
    sendPush(alert).catch(async (error: unknown) => {
      console.error(
        `Web Push dispatcher failed for alert ${alert.id} (${error instanceof Error ? error.name : "unknown error"}).`,
      );
      await prisma.notificationDelivery.create({
        data: {
          alertId: alert.id,
          deviceLabel: "Push dispatcher",
          status: "failed",
          channel: "web-push",
          error: "Push dispatch could not be initialized.",
        },
      });
    }),
    sendEmail(alert).catch(async (error: unknown) => {
      console.error(
        `Email dispatcher failed for alert ${alert.id} (${error instanceof Error ? error.name : "unknown error"}).`,
      );
      await prisma.notificationDelivery.create({
        data: {
          alertId: alert.id,
          deviceLabel: "Email dispatcher",
          status: "failed",
          channel: "email",
          error: "Email dispatch could not be initialized.",
        },
      });
    }),
  ]);
  return alert;
}

async function evaluateAlerts() {
  const [protocols, rooms] = await Promise.all([
    prisma.protocol.findMany(),
    prisma.room.findMany(),
  ]);
  const today = new Date().toISOString().slice(0, 10);
  for (const protocol of protocols) {
    const daysLeft = Math.ceil((protocol.expiresAt.getTime() - Date.now()) / 86_400_000);
    if (daysLeft < 30) {
      await createAlert({
        sourceKey: `protocol:${protocol.code}`,
        type: "protocol",
        title: daysLeft < 0 ? "Protocol approval has expired" : "Protocol renewal approaching",
        description: daysLeft < 0
          ? `${protocol.code} expired ${Math.abs(daysLeft)} days ago. Stop activity outside approved scope and contact the IAEC.`
          : `${protocol.code} expires in ${daysLeft} days. Review renewal requirements with the IAEC.`,
        severity: daysLeft <= 7 ? "critical" : "warning",
      });
    }
    const usage = protocol.animalCount / protocol.quota;
    if (usage > 0.9) {
      await createAlert({
        sourceKey: `quota:${protocol.code}`,
        type: "quota",
        title: `Animal quota at ${Math.round(usage * 100)}%`,
        description: `${protocol.code} has ${protocol.animalCount} of ${protocol.quota} approved animals allocated.`,
        severity: usage >= 1 ? "critical" : "warning",
      });
    }
  }
  for (const room of rooms) {
    if (room.temperature < 20 || room.temperature > 24) {
      await createAlert({
        sourceKey: `temperature:${room.id}:${today}`,
        type: "temperature",
        title: `${room.name} temperature excursion`,
        description: `Recorded temperature is ${room.temperature.toFixed(1)}°C. The operating range is 20–24°C; verify the room and follow the facility SOP.`,
        severity: room.temperature < 18 || room.temperature > 26 ? "critical" : "warning",
      });
    }
  }
}

app.get("/api/health", (_req, res) => res.json({ status: "ok" }));

app.get("/api/bootstrap", async (_req, res) => {
  await evaluateAlerts();
  const [rooms, protocols, alerts, logs, staff, cages, subscriptions] = await Promise.all([
    prisma.room.findMany({ orderBy: { name: "asc" } }),
    prisma.protocol.findMany({ orderBy: { expiresAt: "asc" } }),
    prisma.alert.findMany({ orderBy: { createdAt: "desc" }, take: 30 }),
    prisma.complianceLog.findMany({
      orderBy: { recordedAt: "desc" },
      take: 8,
      include: { staff: { select: { name: true, role: true, badgeId: true } } },
    }),
    prisma.staffCredential.findMany({
      select: { id: true, badgeId: true, name: true, role: true },
      orderBy: { name: "asc" },
    }),
    prisma.cage.findMany({ include: { room: { select: { name: true } } }, orderBy: { code: "asc" } }),
    prisma.pushSubscriptionRecord.count(),
  ]);
  const deliveries = await prisma.notificationDelivery.findMany({
    orderBy: { createdAt: "desc" },
    take: 20,
    include: { alert: { select: { title: true } } },
  });
  res.json({ rooms, protocols, alerts, logs, staff, cages, subscriptions, deliveries });
});

app.post("/api/auth/switch", async (req, res) => {
  const badgeId = typeof req.body?.badgeId === "string" ? req.body.badgeId.trim() : "";
  const pin = typeof req.body?.pin === "string" ? req.body.pin : "";
  const attemptKey = `${req.ip}:${badgeId}`;
  if (!validatePinAttempt(attemptKey)) {
    res.status(429).json({ error: "Too many PIN attempts. Wait one minute and try again." });
    return;
  }
  const staff = await prisma.staffCredential.findUnique({ where: { badgeId } });
  if (!staff || !verifyPin(pin, staff.pinHash)) {
    res.status(401).json({ error: "Badge or PIN is incorrect." });
    return;
  }
  pinAttempts.delete(attemptKey);
  res.json({
    token: signSession(staff),
    staff: { id: staff.id, badgeId: staff.badgeId, name: staff.name, role: staff.role },
  });
});

app.post("/api/auth/pin", authenticate, async (req, res) => {
  const currentPin = typeof req.body?.currentPin === "string" ? req.body.currentPin : "";
  const newPin = typeof req.body?.newPin === "string" ? req.body.newPin : "";
  if (!verifyPin(currentPin, req.staff!.pinHash)) {
    res.status(401).json({ error: "Current PIN is incorrect." });
    return;
  }
  if (!/^\d{4}$/.test(newPin) || newPin === currentPin) {
    res.status(400).json({ error: "Choose a different four-digit PIN." });
    return;
  }
  const salt = randomBytes(16).toString("hex");
  await prisma.staffCredential.update({
    where: { id: req.staff!.id },
    data: { pinHash: `${salt}:${hashPin(newPin, salt)}`, pinUpdatedAt: new Date() },
  });
  res.json({ ok: true });
});

app.get("/api/logs/export", authenticate, async (_req, res) => {
  const logs = await prisma.complianceLog.findMany({
    orderBy: { recordedAt: "desc" },
    include: { staff: { select: { name: true, role: true, badgeId: true } } },
  });
  res.json({ logs });
});

app.get("/api/cages/:id/logs", async (req, res) => {
  const cage = await prisma.cage.findUnique({ where: { id: req.params.id } });
  if (!cage) {
    res.status(404).json({ error: "The selected cage was not found." });
    return;
  }
  const logs = await prisma.complianceLog.findMany({
    where: { targetId: cage.id },
    orderBy: { recordedAt: "desc" },
    take: 100,
    include: { staff: { select: { name: true, role: true, badgeId: true } } },
  });
  res.json({ logs });
});

app.post("/api/logs", authenticate, async (req, res) => {
  const { category, targetId, targetLabel, details } = req.body ?? {};
  if (![category, targetId, targetLabel, details].every((value) => typeof value === "string" && value.trim())) {
    res.status(400).json({ error: "Complete each required log field." });
    return;
  }
  if ([category, targetId, targetLabel, details].some((value) => value.length > 500)) {
    res.status(400).json({ error: "Log details must be 500 characters or fewer." });
    return;
  }
  const normalizedCategory = category.trim();
  let canonicalTargetLabel: string;
  if (normalizedCategory === "Room Environment") {
    const room = await prisma.room.findUnique({ where: { id: targetId.trim() } });
    if (!room) {
      res.status(404).json({ error: "The selected animal room was not found." });
      return;
    }
    canonicalTargetLabel = room.name;
  } else if (normalizedCategory === "Cage Observation" || normalizedCategory === "Mortality / Transfer") {
    const cage = await prisma.cage.findUnique({ where: { id: targetId.trim() } });
    if (!cage) {
      res.status(404).json({ error: "The selected cage was not found." });
      return;
    }
    canonicalTargetLabel = cage.code;
  } else {
    res.status(400).json({ error: "Choose a supported facility log category." });
    return;
  }
  const log = await prisma.complianceLog.create({
    data: {
      category: normalizedCategory,
      targetId: targetId.trim(),
      targetLabel: canonicalTargetLabel,
      details: details.trim(),
      staffId: req.staff!.id,
    },
    include: { staff: { select: { name: true, role: true, badgeId: true } } },
  });
  if (normalizedCategory === "Room Environment") {
    const match = details.match(/(-?\d+(?:\.\d+)?)\s*°?\s*C/i);
    const temperature = match ? Number(match[1]) : Number.NaN;
    if (Number.isFinite(temperature)) {
      const room = await prisma.room.update({
        where: { id: targetId.trim() },
        data: { temperature },
      });
      if (temperature < 20 || temperature > 24) {
        const today = new Date().toISOString().slice(0, 10);
        await createAlert({
          sourceKey: `temperature:${room.id}:${today}`,
          type: "temperature",
          title: `${room.name} temperature excursion`,
          description: `Recorded temperature is ${temperature.toFixed(1)}°C. The operating range is 20–24°C; verify the room and follow the facility SOP.`,
          severity: temperature < 18 || temperature > 26 ? "critical" : "warning",
        });
      }
    }
  }
  res.status(201).json({ log });
});

app.post("/api/alerts/:id/acknowledge", authenticate, async (req, res) => {
  const alert = await prisma.alert.findUnique({ where: { id: req.params.id } });
  if (!alert) {
    res.status(404).json({ error: "Alert not found." });
    return;
  }
  if (alert.acknowledged) {
    res.json({ alert });
    return;
  }
  const [updated] = await prisma.$transaction([
    prisma.alert.update({
      where: { id: alert.id },
      data: {
        acknowledged: true,
        acknowledgedAt: new Date(),
        acknowledgedById: req.staff!.id,
      },
    }),
    prisma.complianceLog.create({
      data: {
        category: "Alert acknowledgement",
        targetId: alert.id,
        targetLabel: alert.title,
        details: `Alert acknowledged: ${alert.description}`,
        staffId: req.staff!.id,
      },
    }),
  ]);
  res.json({ alert: updated });
});

app.get("/api/push/vapid-public-key", async (_req, res) => {
  const keys = await vapidKeys();
  res.json({ publicKey: keys.publicKey });
});

app.post("/api/push/subscriptions", authenticate, async (req, res) => {
  const subscription = req.body?.subscription;
  const keys = subscription?.keys;
  if (
    typeof subscription?.endpoint !== "string" ||
    typeof keys?.p256dh !== "string" ||
    typeof keys?.auth !== "string"
  ) {
    res.status(400).json({ error: "The browser push subscription is incomplete." });
    return;
  }
  await prisma.pushSubscriptionRecord.upsert({
    where: { endpoint: subscription.endpoint },
    update: {
      p256dh: keys.p256dh,
      auth: keys.auth,
      deviceLabel: String(req.body.deviceLabel ?? "This device").slice(0, 100),
      userRole: req.staff!.role,
    },
    create: {
      endpoint: subscription.endpoint,
      p256dh: keys.p256dh,
      auth: keys.auth,
      deviceLabel: String(req.body.deviceLabel ?? "This device").slice(0, 100),
      userRole: req.staff!.role,
    },
  });
  res.status(201).json({ ok: true });
});

app.delete("/api/push/subscriptions", authenticate, async (req, res) => {
  const endpoint = typeof req.body?.endpoint === "string" ? req.body.endpoint : "";
  if (!endpoint) {
    res.status(400).json({ error: "Subscription endpoint is required." });
    return;
  }
  await prisma.pushSubscriptionRecord.deleteMany({ where: { endpoint } });
  res.json({ ok: true });
});

app.use(express.static(webDirectory));
app.get("/{*path}", (_req, res) => res.sendFile(path.join(webDirectory, "index.html")));
app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
  console.error("Request failed:", error);
  res.status(500).json({ error: "The request could not be completed. Check the server logs." });
});

async function start() {
  await prisma.$connect();
  app.listen(port, () => {
    console.log(`VivaComply API listening on http://localhost:${port}`);
  });
  void evaluateAlerts().catch((error: unknown) => {
    console.error("Initial alert evaluation failed:", error);
  });
  const alertTimer = setInterval(() => {
    void evaluateAlerts().catch((error: unknown) => {
      console.error("Scheduled alert evaluation failed:", error);
    });
  }, 15 * 60 * 1000);
  alertTimer.unref();
}

start().catch((error: unknown) => {
  console.error("Server startup failed. Run npm run db:setup first.", error);
  process.exitCode = 1;
});
