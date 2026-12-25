// worker 의 설정 스키마 — 공통(APP_ENV·LOG_LEVEL) + DATABASE_URL + worker 전용 키.
// 키의 정본은 docs/design/01-repository-structure.md §8 이다.
import {
	baseSchema,
	type ConfigOf,
	defineSchema,
	field,
	fields,
	mergeSchemas,
} from "@pf/config";

// 전달·재시도 키(F13 §3). 모두 1 이상이어야 한다.
const deliveryFields = {
	LEASE_SECONDS: field.int({ default: 30 }),
	HANDLER_TIMEOUT_SECONDS: field.int({ default: 10 }),
	REAPER_INTERVAL_SECONDS: field.int({ default: 10 }),
	RETRY_BASE_SECONDS: field.int({ default: 1 }),
	RETRY_FACTOR: field.int({ default: 2 }),
	RETRY_CAP_SECONDS: field.int({ default: 300 }),
	MAX_ATTEMPTS: field.int({ default: 8 }),
	CLAIM_BATCH_SIZE: field.int({ default: 50 }),
};

export const workerSchema = mergeSchemas(
	baseSchema,
	defineSchema(
		{
			DATABASE_URL: fields.DATABASE_URL,
			WORKER_PORT: field.int({ default: 3003 }),
			...deliveryFields,
		},
		[
			{
				id: "delivery_values_positive",
				check: (config) =>
					Object.keys(deliveryFields).every(
						(key) => config[key as keyof typeof deliveryFields] >= 1,
					),
			},
			{
				// 임대 안에 처리 제한이 두 번은 들어가야 회수와 겹치지 않는다.
				id: "handler_timeout_within_lease",
				check: (config) =>
					config.HANDLER_TIMEOUT_SECONDS * 2 <= config.LEASE_SECONDS,
			},
		],
	),
);

export type WorkerConfig = ConfigOf<typeof workerSchema>;
