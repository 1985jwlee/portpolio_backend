// 목록 커서 — `{"e":"<uuid>"}` 의 base64url.
import { Result, type Uuid, ValidationError } from "@pf/kernel";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function encodeCursor(entryId: Uuid): string {
	return Buffer.from(JSON.stringify({ e: entryId })).toString("base64url");
}

export function decodeCursor(cursor: string): Result<Uuid, ValidationError> {
	const invalid = Result.err(
		new ValidationError({ message: "커서가 올바르지 않다" }),
	);
	let parsed: unknown;
	try {
		// 클라이언트가 보낸 값이라 JSON 이 아닐 수 있다.
		parsed = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
	} catch {
		return invalid;
	}
	if (typeof parsed !== "object" || parsed === null || !("e" in parsed)) {
		return invalid;
	}
	// uuid 가 아닌 값이 질의까지 가면 DB 오류(500)가 된다.
	return typeof parsed.e === "string" && UUID.test(parsed.e)
		? Result.ok(parsed.e)
		: invalid;
}
