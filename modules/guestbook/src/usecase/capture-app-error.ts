import { AppError, Result, TransientError } from "@pf/kernel";

/**
 * 포트가 던진 `AppError` 를 `Err` 로 바꾼다. 트랜잭션 안에서 던지면 UoW 가 `TransientError` 가
 * 아닌 것을 `PermanentError` 로 바꿔 원래 오류 종류가 사라진다. 그 밖의 예외(버그)는 잡지 않는다.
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

/**
 * 트랜잭션 콜백 안에서 쓰는 `captureAppError`. `TransientError` 는 다시 던진다 —
 * `Err` 로 돌려주면 UoW 가 끝 모양을 `transient` 가 아니라 `domain_error` 로 남긴다.
 */
export async function captureAppErrorInTx<T>(
	run: () => Promise<T>,
): Promise<Result<T, AppError>> {
	const result = await captureAppError(run);
	if (!result.ok && result.error instanceof TransientError) {
		throw result.error;
	}
	return result;
}
