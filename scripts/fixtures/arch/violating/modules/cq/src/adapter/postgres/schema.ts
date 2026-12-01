// 실제 schema.ts 와 같은 호출 모양(pgSchema 변수 + .table)을 지역 함수로 흉내 낸다 — 외부 패키지 해석에 기대지 않는다.
const pgSchema = (name: string) => ({
	table: (table: string) => `${name}.${table}`,
});
const cq = pgSchema("cq");
export const entry = cq.table("entry");
export const secret = cq.table("secret");
