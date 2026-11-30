import { AppError, Result } from "@pf/kernel";

/**
 * 포트가 던진 `AppError` 를 `Err` 로 바꾼다. 포트 계약상 던지는 것은 `AppError` 뿐이라
 * 그 밖의 예외(버그)는 잡지 않고 그대로 올린다 — 삼키면 결함이 정상 오류처럼 보인다.
 */
export async function captureAppError<T>(
	run: () => Promise<T>,
): Promise<Result<T, AppError>> {
	try {
		return Result.ok(await run());
	} catch (error) {
		if (error instanceof AppError) {
			return Result.err(error);
		}
		throw error;
	}
}
