import { BadRequestException } from "@nestjs/common";

// Keep offset clients working. Cursor pages never skip the preceding rows.
export function pageWindow(offset: number, after?: string) {
  if (
    after !== undefined &&
    (offset || typeof after !== "string" || !after.length)
  )
    throw new BadRequestException();
  return offset
    ? { sql: " offset :skipRows rows", binds: { skipRows: offset } }
    : { sql: "", binds: {} };
}

export function sequenceCursor(value: string) {
  if (!/^[1-9]\d{0,27}$/.test(value)) throw new BadRequestException();
  return value;
}
