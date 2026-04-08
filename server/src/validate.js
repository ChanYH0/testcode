import { z } from "zod";

export const UsernameSchema = z
  .string()
  .trim()
  .min(3, "Username must be at least 3 characters.")
  .max(32, "Username must be at most 32 characters.")
  .regex(
    /^[a-zA-Z0-9_]+$/,
    "Username can only contain letters, numbers, and underscore (_)."
  );

export const PasswordSchema = z
  .string()
  .min(10, "Password must be at least 10 characters.")
  .max(128, "Password must be at most 128 characters.");

export const IdentityPkB64Schema = z
  .string()
  .min(32)
  .max(2000)
  .regex(/^[A-Za-z0-9+/=_-]+$/);

export const OtpSchema = z
  .string()
  .trim()
  .regex(/^[0-9]{6}$/, "OTP must be exactly 6 digits.");

export function zodErrorToMessage(err) {
  if (!err?.issues?.length) return "Invalid input";
  return err.issues.map((i) => i.message).join(" ");
}

