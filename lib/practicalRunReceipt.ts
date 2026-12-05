import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { practicalRunGrade, type PracticalRunGrade } from "./practicalRun";

const RECEIPT_LIFETIME_MS = 2 * 60 * 60 * 1000;
const receiptSchema = z.object({ id: z.string().uuid(), owner: z.string().uuid(), checkedAt: z.number().int(), grade: practicalRunGrade }).strict();

function signature(payload: string, secret: string) {
  return createHmac("sha256", secret).update("skillstitch-practical-run-v1:").update(payload).digest();
}

export function issuePracticalRunReceipt(owner: string, grade: PracticalRunGrade, now = Date.now()) {
  const secret = process.env.ML_ASSESSMENT_SECRET || process.env.ML_SERVICE_TOKEN;
  if (!secret || secret.length < 32) return null;
  const receipt = receiptSchema.parse({ id: randomUUID(), owner, checkedAt: now, grade });
  const payload = Buffer.from(JSON.stringify(receipt)).toString("base64url");
  return `${payload}.${signature(payload, secret).toString("base64url")}`;
}

export function verifyPracticalRunReceipt(token: string, owner: string, now = Date.now()) {
  const secret = process.env.ML_ASSESSMENT_SECRET || process.env.ML_SERVICE_TOKEN;
  if (!secret || secret.length < 32 || token.length > 2000) return null;
  const match = /^([\w-]+)\.([\w-]{43})$/.exec(token);
  if (!match) return null;
  const [, payload, signed] = match;
  const supplied = Buffer.from(signed, "base64url");
  if (supplied.length !== 32 || !timingSafeEqual(signature(payload, secret), supplied)) return null;

  try {
    const receipt = receiptSchema.parse(JSON.parse(Buffer.from(payload, "base64url").toString("utf8")));
    if (receipt.owner !== owner || receipt.checkedAt > now || now - receipt.checkedAt >= RECEIPT_LIFETIME_MS) return null;
    return receipt;
  } catch {
    return null;
  }
}
