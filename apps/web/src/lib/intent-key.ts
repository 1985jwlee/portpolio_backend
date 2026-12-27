// 쓰기 의도와 멱등 키 — 같은 입력을 다시 보내면 같은 키, 입력이 달라지면 새 키다.

export type Intent<T> = { readonly key: string; readonly input: T };

function sameContent(a: unknown, b: unknown): boolean {
	const left = Object.entries(a as Record<string, unknown>);
	const right = b as Record<string, unknown>;
	return (
		left.length === Object.keys(right).length &&
		left.every(([name, value]) => right[name] === value)
	);
}

export function intentFor<T extends object>(
	previous: Intent<T> | undefined,
	input: T,
	newId: () => string,
): Intent<T> {
	return previous !== undefined && sameContent(previous.input, input)
		? previous
		: { key: newId(), input };
}
