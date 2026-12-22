import { badRequest } from "../common/errors";
import bcrypt from "bcryptjs";

export const PASSWORD_MIN = 8;
export function newPassword(value: unknown): string {
  if (typeof value !== "string" || value.trim().length < PASSWORD_MIN || Buffer.byteLength(value) > 72)
    throw badRequest("Use at least 8 characters and at most 72 bytes.");
  return value;
}

export const hashPassword = (pw: string) => bcrypt.hash(pw, 10);
export const checkPassword = async (pw: string, hash?: string | null) => (hash ? bcrypt.compare(pw, hash) : false);
