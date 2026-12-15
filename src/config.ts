import { homedir } from "node:os";
import { join } from "node:path";

export interface Config {
  dataDir: string;
  dbPath: string;
  publicUrl: string;
  token: string;
  host: string;
  port: number;
  stripeKey: string;
  stripeWebhookSecret: string;
  smtpUrl: string;
  mailFrom: string;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const dataDir = env.DULY_DATA_DIR || join(homedir(), ".duly");
  return {
    dataDir,
    dbPath: join(dataDir, "duly.db"),
    publicUrl: (env.DULY_PUBLIC_URL || "").replace(/\/+$/, ""),
    token: env.DULY_TOKEN || "",
    host: env.HOST || "127.0.0.1",
    port: Number(env.PORT || 4747),
    stripeKey: env.STRIPE_SECRET_KEY || "",
    stripeWebhookSecret: env.STRIPE_WEBHOOK_SECRET || "",
    smtpUrl: env.SMTP_URL || "",
    mailFrom: env.MAIL_FROM || "",
  };
}
